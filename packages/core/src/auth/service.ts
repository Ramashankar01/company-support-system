import argon2 from 'argon2';
import { SignJWT, jwtVerify } from 'jose';
import type { AppConfig } from '../config';
import { AppError, badRequest, unauthorized } from '../errors';
import { decryptAny, encrypt, newId, randomToken, sha256 } from '../crypto';
import { generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, otpauthUri, verifyTotp } from './totp';
import type { DataStore, RoleRecord, UserRecord } from '../ports';
import { PERMISSION_CODES } from '@cs/shared';

export interface Principal {
  kind: 'user' | 'apikey';
  userId: string | null;
  tenantId: string | null;
  isPlatformAdmin: boolean;
  permissions: Set<string>;
  apiKeyId?: string;
}

export interface ClientCtx { ip?: string | null; userAgent?: string | null }

/** Platform admins are not tenant members; they only get platform-level capabilities. */
export const PLATFORM_ADMIN_PERMISSIONS = ['tenants.manage', 'tenants.view'];
export const PLATFORM_ADMIN_LANDING = '/super-admin';

export const hashPassword = (pw: string) => argon2.hash(pw, { type: argon2.argon2id });
// Verified against when the user is unknown, to keep response timing similar.
let dummyHash: Promise<string> | undefined;

export function checkPasswordPolicy(pw: string): string | null {
  if (pw.length < 10) return 'Password must be at least 10 characters';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'Password needs upper, lower case letters and a digit';
  return null;
}

export function permissionsFor(user: { isPlatformAdmin: boolean }, roles: RoleRecord[]): Set<string> {
  if (user.isPlatformAdmin) return new Set(PLATFORM_ADMIN_PERMISSIONS);
  const known = new Set<string>(PERMISSION_CODES);
  return new Set(roles.flatMap((r) => r.permissions).filter((p) => known.has(p)));
}

export function landingPathFor(user: { isPlatformAdmin: boolean }, roles: RoleRecord[]): string {
  if (user.isPlatformAdmin) return PLATFORM_ADMIN_LANDING;
  // Highest-privilege role (most permissions) decides the landing page; configured per role by the tenant admin.
  const best = [...roles].sort((a, b) => b.permissions.length - a.permissions.length || a.name.localeCompare(b.name))[0];
  return best?.landingPath ?? '/';
}

export class AuthService {
  private secret: Uint8Array;
  constructor(private store: DataStore, private cfg: AppConfig) {
    this.secret = new TextEncoder().encode(cfg.jwtSecret);
  }

  async signAccessToken(user: UserRecord): Promise<string> {
    return new SignJWT({ tid: user.tenantId, pa: user.isPlatformAdmin })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setIssuedAt()
      .setExpirationTime(`${this.cfg.accessTtlSeconds}s`)
      .sign(this.secret);
  }

  /** Verifies a bearer JWT and loads a fresh principal (roles/status are re-read, so revocations apply immediately). */
  async principalFromAccessToken(token: string): Promise<Principal> {
    let sub: string | undefined;
    try {
      const { payload } = await jwtVerify(token, this.secret, { algorithms: ['HS256'] });
      if (payload.purpose) throw new Error('not an access token'); // e.g. an MFA challenge token
      sub = payload.sub;
    } catch {
      throw unauthorized('Invalid or expired token');
    }
    const user = sub ? await this.store.platform.auth.getUser(sub) : null;
    if (!user || user.status !== 'active') throw unauthorized('Invalid or expired token');
    if (user.tenantId) {
      const t = await this.store.platform.tenants.get(user.tenantId);
      if (!t || t.status !== 'active') throw unauthorized('Tenant is not active');
    }
    return { kind: 'user', userId: user.id, tenantId: user.tenantId, isPlatformAdmin: user.isPlatformAdmin, permissions: permissionsFor(user, user.roles) };
  }

  async principalFromApiKey(raw: string): Promise<Principal> {
    const rec = await this.store.platform.auth.findApiKeyByHash(sha256(raw));
    if (!rec || rec.revokedAt || (rec.expiresAt && rec.expiresAt < new Date())) throw unauthorized('Invalid API key');
    const t = await this.store.platform.tenants.get(rec.tenantId);
    if (!t || t.status !== 'active') throw unauthorized('Tenant is not active');
    void this.store.platform.auth.touchApiKey(rec.id).catch(() => undefined);
    const known = new Set<string>(PERMISSION_CODES);
    return {
      kind: 'apikey', userId: null, tenantId: rec.tenantId, isPlatformAdmin: false, apiKeyId: rec.id,
      permissions: new Set(rec.permissions.filter((p) => known.has(p))),
    };
  }

  private async issue(user: UserRecord, ctx: ClientCtx, familyId = newId()) {
    const refreshToken = randomToken(48);
    await this.store.platform.auth.createSession({
      id: newId(), userId: user.id, tenantId: user.tenantId, familyId, tokenHash: sha256(refreshToken),
      expiresAt: new Date(Date.now() + this.cfg.refreshTtlDays * 86400_000), ip: ctx.ip, userAgent: ctx.userAgent,
    });
    return { accessToken: await this.signAccessToken(user), refreshToken, expiresIn: this.cfg.accessTtlSeconds };
  }

  private async buildSession(userId: string) {
    const full = await this.store.platform.auth.getUser(userId);
    if (!full) throw unauthorized();
    const tenant = full.tenantId ? await this.store.platform.tenants.get(full.tenantId) : null;
    const settings = full.tenantId ? await this.store.platform.tenants.getSettings(full.tenantId) : null;
    return {
      user: { id: full.id, email: full.email, name: full.name, isPlatformAdmin: full.isPlatformAdmin },
      tenant: tenant && { id: tenant.id, slug: tenant.slug, name: tenant.name, branding: settings?.branding ?? {} },
      roles: full.roles.map((r) => ({ id: r.id, name: r.name })),
      permissions: [...permissionsFor(full, full.roles)].sort(),
      redirectTo: landingPathFor(full, full.roles),
    };
  }

  async me(userId: string) { return this.buildSession(userId); }

  async login(input: { email: string; password: string; tenant?: string }, ctx: ClientCtx) {
    const email = input.email.trim().toLowerCase();
    const auth = this.store.platform.auth;
    const fail = async (reason: string, user?: UserRecord | null, tenantId: string | null = null): Promise<never> => {
      await auth.logLogin({ id: newId(), tenantId: user?.tenantId ?? tenantId, userId: user?.id ?? null, email, success: false, reason, ip: ctx.ip, userAgent: ctx.userAgent });
      throw unauthorized('Invalid credentials');
    };

    let user: UserRecord | null = null;
    let tenantId: string | null = null;
    if (input.tenant) {
      const t = await this.store.platform.tenants.getBySlug(input.tenant.trim().toLowerCase());
      if (t) { tenantId = t.id; user = await auth.findUserInTenant(t.id, email); }
    } else {
      user = await auth.findPlatformAdmin(email);
      if (!user) {
        const matches = await auth.findUsersByEmail(email);
        if (matches.length > 1) throw new AppError(409, 'tenant_required', 'Multiple organizations use this email; provide the tenant');
        user = matches[0] ?? null;
      }
    }

    if (!user) {
      dummyHash ??= hashPassword('dummy-password-for-timing');
      await argon2.verify(await dummyHash, input.password).catch(() => false);
      return fail('unknown_user', null, tenantId);
    }
    if (user.lockedUntil && user.lockedUntil > new Date()) return fail('locked', user);
    if (user.status !== 'active') return fail('disabled', user);
    if (user.tenantId) {
      const t = await this.store.platform.tenants.get(user.tenantId);
      if (!t || t.status !== 'active') return fail('tenant_inactive', user);
    }

    const ok = await argon2.verify(user.passwordHash, input.password).catch(() => false);
    if (!ok) {
      const attempts = user.failedLogins + 1;
      const lock = attempts >= this.cfg.maxFailedLogins ? new Date(Date.now() + this.cfg.lockMinutes * 60_000) : null;
      await auth.recordLoginFailure(user.id, lock);
      return fail('bad_password', user);
    }

    if (user.mfaEnabled) {
      // password is right, but no session yet: the caller must present a second factor within five minutes
      await auth.logLogin({ id: newId(), tenantId: user.tenantId, userId: user.id, email, success: false, reason: 'mfa_pending', ip: ctx.ip, userAgent: ctx.userAgent });
      const mfaToken = await new SignJWT({ purpose: 'mfa' }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuedAt().setExpirationTime('5m').sign(this.secret);
      return { mfaRequired: true as const, mfaToken };
    }
    return this.complete(user, email, ctx);
  }

  private async complete(user: UserRecord, email: string, ctx: ClientCtx) {
    const auth = this.store.platform.auth;
    await auth.recordLoginSuccess(user.id);
    await auth.logLogin({ id: newId(), tenantId: user.tenantId, userId: user.id, email, success: true, ip: ctx.ip, userAgent: ctx.userAgent });
    const tokens = await this.issue(user, ctx);
    return { mfaRequired: false as const, ...tokens, ...(await this.buildSession(user.id)) };
  }

  /** Second step of sign-in: an authenticator code or a one-time recovery code. Wrong answers count toward the same lockout as passwords. */
  async loginMfa(input: { mfaToken: string; code?: string; recoveryCode?: string }, ctx: ClientCtx) {
    const auth = this.store.platform.auth;
    let sub: string | undefined;
    try {
      const { payload } = await jwtVerify(input.mfaToken, this.secret, { algorithms: ['HS256'] });
      if (payload.purpose !== 'mfa') throw new Error('wrong token');
      sub = payload.sub;
    } catch { throw unauthorized('Sign-in expired. Please start again.'); }
    const user = sub ? await auth.getUser(sub) : null;
    if (!user || user.status !== 'active' || !user.mfaEnabled) throw unauthorized('Sign-in expired. Please start again.');
    if (user.lockedUntil && user.lockedUntil > new Date()) throw unauthorized('Invalid credentials');
    if (user.tenantId) {
      const t = await this.store.platform.tenants.get(user.tenantId);
      if (!t || t.status !== 'active') throw unauthorized('Invalid credentials');
    }
    const state = await auth.getMfaState(user.id);
    let ok = false;
    if (state?.secretEnc && input.code) {
      const step = verifyTotp(decryptAny(state.secretEnc, [this.cfg.encryptionKey, ...this.cfg.previousEncryptionKeys]), input.code, { lastUsedStep: state.lastStep });
      if (step !== null) { await auth.setMfaLastStep(user.id, step); ok = true; }
    } else if (input.recoveryCode) {
      ok = await auth.consumeRecoveryCode(user.id, hashRecoveryCode(input.recoveryCode));
    }
    if (!ok) {
      const lock = user.failedLogins + 1 >= this.cfg.maxFailedLogins ? new Date(Date.now() + this.cfg.lockMinutes * 60_000) : null;
      await auth.recordLoginFailure(user.id, lock);
      await auth.logLogin({ id: newId(), tenantId: user.tenantId, userId: user.id, email: user.email, success: false, reason: 'bad_mfa', ip: ctx.ip, userAgent: ctx.userAgent });
      throw unauthorized('Invalid code');
    }
    return this.complete(user, user.email, ctx);
  }

  /* ---- MFA management (signed-in user) */

  async mfaStatus(userId: string) {
    const s = await this.store.platform.auth.getMfaState(userId);
    return { enabled: !!s?.enabled, recoveryCodesLeft: s?.recoveryHashes.length ?? 0 };
  }

  /** Starts enrollment: stores a fresh secret (encrypted) that is not active until a valid code proves the app is set up. */
  async mfaSetup(userId: string) {
    const user = await this.store.platform.auth.getUser(userId);
    if (!user) throw unauthorized();
    if ((await this.store.platform.auth.getMfaState(userId))?.enabled) throw badRequest('Two-factor authentication is already on. Turn it off first to set it up again.');
    const secret = generateTotpSecret();
    await this.store.platform.auth.startMfaEnrollment(userId, encrypt(secret, this.cfg.encryptionKey));
    return { secret, otpauthUri: otpauthUri({ secret, account: user.email, issuer: 'Support Platform' }) };
  }

  async mfaEnable(userId: string, code: string) {
    const auth = this.store.platform.auth;
    const state = await auth.getMfaState(userId);
    if (!state?.secretEnc) throw badRequest('Start setup first');
    if (state.enabled) throw badRequest('Two-factor authentication is already on');
    const step = verifyTotp(decryptAny(state.secretEnc, [this.cfg.encryptionKey, ...this.cfg.previousEncryptionKeys]), code);
    if (step === null) throw badRequest('That code is not valid. Check the time on your phone and try the next code.');
    const codes = generateRecoveryCodes();
    await auth.enableMfa(userId, codes.map(hashRecoveryCode), step);
    return { recoveryCodes: codes }; // the only time they are ever shown
  }

  /** Turning MFA off needs the password AND a current code, so a stolen session alone cannot remove it. */
  async mfaDisable(userId: string, password: string, input: { code?: string; recoveryCode?: string }) {
    const auth = this.store.platform.auth;
    const user = await auth.getUser(userId);
    const state = await auth.getMfaState(userId);
    if (!user || !state?.enabled || !state.secretEnc) throw badRequest('Two-factor authentication is not on');
    if (!(await argon2.verify(user.passwordHash, password).catch(() => false))) throw unauthorized('Invalid credentials');
    let ok = false;
    if (input.code) ok = verifyTotp(decryptAny(state.secretEnc, [this.cfg.encryptionKey, ...this.cfg.previousEncryptionKeys]), input.code, { lastUsedStep: state.lastStep }) !== null;
    else if (input.recoveryCode) ok = await auth.consumeRecoveryCode(userId, hashRecoveryCode(input.recoveryCode));
    if (!ok) throw unauthorized('Invalid code');
    await auth.disableMfa(userId);
  }

  /* ---- passwords and sessions */

  /** Changing a password signs out every other device. The current device keeps its session. */
  async changePassword(userId: string, current: string, next: string, keepRefreshToken?: string) {
    const auth = this.store.platform.auth;
    const user = await auth.getUser(userId);
    if (!user || !(await argon2.verify(user.passwordHash, current).catch(() => false))) throw unauthorized('Current password is incorrect');
    const problem = checkPasswordPolicy(next);
    if (problem) throw badRequest(problem);
    if (await argon2.verify(user.passwordHash, next).catch(() => false)) throw badRequest('Choose a password you have not used just now');
    await auth.setPassword(userId, await hashPassword(next));
    const keep = keepRefreshToken ? (await auth.findSessionByHash(sha256(keepRefreshToken)))?.familyId : undefined;
    for (const s of await auth.listSessions(userId)) if (s.familyId !== keep) await auth.revokeSessionOf(userId, s.id);
  }

  async listSessions(userId: string, currentRefreshToken?: string) {
    const auth = this.store.platform.auth;
    const current = currentRefreshToken ? (await auth.findSessionByHash(sha256(currentRefreshToken)))?.familyId : undefined;
    return (await auth.listSessions(userId)).map((s) => ({ id: s.id, ip: s.ip, userAgent: s.userAgent, createdAt: s.createdAt, expiresAt: s.expiresAt, current: s.familyId === current }));
  }

  /** Rotating refresh tokens with reuse detection: replaying a used token revokes the whole family. */
  async refresh(refreshToken: string, ctx: ClientCtx) {
    const auth = this.store.platform.auth;
    const s = await auth.findSessionByHash(sha256(refreshToken));
    if (!s) throw unauthorized('Invalid refresh token');
    if (s.revokedAt) { await auth.revokeFamily(s.familyId); throw unauthorized('Invalid refresh token'); }
    if (s.expiresAt < new Date()) throw unauthorized('Refresh token expired');
    const full = await auth.getUser(s.userId);
    if (!full || full.status !== 'active') throw unauthorized('Invalid refresh token');
    if (full.tenantId) {
      const t = await this.store.platform.tenants.get(full.tenantId);
      if (!t || t.status !== 'active') throw unauthorized('Tenant is not active');
    }
    await auth.revokeSession(s.id);
    const tokens = await this.issue(full, ctx, s.familyId);
    return { ...tokens, ...(await this.buildSession(full.id)) };
  }

  async logout(refreshToken: string | undefined) {
    if (!refreshToken) return;
    const s = await this.store.platform.auth.findSessionByHash(sha256(refreshToken));
    if (s) await this.store.platform.auth.revokeFamily(s.familyId);
  }
}
