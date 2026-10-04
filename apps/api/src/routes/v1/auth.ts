import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { forbidden, notFound, unauthorized } from '@cs/core';
import { audit, checkOrigin, ok, parse, principal, type Deps } from '../../context';

const loginBody = z.object({ email: z.string().email().max(254), password: z.string().min(1).max(200), tenant: z.string().max(60).optional() });
const mfaLoginBody = z.object({ mfaToken: z.string().min(10).max(2000), code: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().min(8).max(20).optional() })
  .refine((b) => !!b.code !== !!b.recoveryCode, { message: 'Send either code or recoveryCode' });
const refreshBody = z.object({ refreshToken: z.string().max(200).optional() }).optional();
const passwordBody = z.object({ currentPassword: z.string().min(1).max(200), newPassword: z.string().min(1).max(200) });
const mfaDisableBody = z.object({ password: z.string().min(1).max(200), code: z.string().regex(/^\d{6}$/).optional(), recoveryCode: z.string().min(8).max(20).optional() })
  .refine((b) => !!b.code !== !!b.recoveryCode, { message: 'Send either code or recoveryCode' });

export async function authRoutes(app: FastifyInstance, deps: Deps) {
  const cookieOpts = { httpOnly: true, sameSite: 'strict' as const, secure: deps.cfg.isProd, path: '/api/v1/auth', maxAge: deps.cfg.refreshTtlDays * 86400 };
  const respond = (reply: FastifyReply, wantBody: boolean, r: { refreshToken: string } & Record<string, unknown>) => {
    const { refreshToken, ...rest } = r;
    reply.setCookie('rt', refreshToken, cookieOpts);
    // Browser clients get the refresh token only as an httpOnly cookie. Server-to-server clients may opt in to the body.
    return ok(wantBody ? { ...rest, refreshToken } : rest);
  };
  const wantsBody = (h: string | string[] | undefined) => h === 'body';
  const ctx = (req: FastifyRequest) => ({ ip: req.ip, userAgent: req.headers['user-agent'] });
  const me = (req: FastifyRequest): string => {
    const uid = principal(req).userId;
    if (!uid) throw forbidden('This is for signed-in users, not API keys');
    return uid;
  };
  const loginLimit = { rateLimit: { max: deps.loginRateLimit, timeWindow: '1 minute' } };

  app.post('/auth/login', { config: { public: true, ...loginLimit } }, async (req, reply) => {
    checkOrigin(req, deps.cfg);
    const body = parse(loginBody, req.body);
    const r = await deps.auth.login(body, ctx(req));
    if (r.mfaRequired) return ok({ mfaRequired: true, mfaToken: r.mfaToken }); // no session or cookie until the second factor is proven
    const { mfaRequired: _m, ...session } = r;
    return respond(reply, wantsBody(req.headers['x-token-transport']), session);
  });

  app.post('/auth/login/mfa', { config: { public: true, ...loginLimit } }, async (req, reply) => {
    checkOrigin(req, deps.cfg);
    const body = parse(mfaLoginBody, req.body);
    const { mfaRequired: _m, ...session } = await deps.auth.loginMfa(body, ctx(req));
    return respond(reply, wantsBody(req.headers['x-token-transport']), session);
  });

  app.post('/auth/refresh', { config: { public: true, rateLimit: { max: deps.cfg.refreshRatePerMinute, timeWindow: '1 minute' } } }, async (req, reply) => {
    checkOrigin(req, deps.cfg);
    const body = parse(refreshBody, req.body);
    const token = req.cookies.rt ?? body?.refreshToken;
    if (!token) throw unauthorized('Missing refresh token');
    const { mfaRequired: _m, ...session } = { mfaRequired: false, ...(await deps.auth.refresh(token, ctx(req))) };
    return respond(reply, wantsBody(req.headers['x-token-transport']), session);
  });

  app.post('/auth/logout', { config: { public: true } }, async (req, reply) => {
    checkOrigin(req, deps.cfg);
    const body = parse(refreshBody, req.body);
    await deps.auth.logout(req.cookies.rt ?? body?.refreshToken);
    reply.clearCookie('rt', { path: cookieOpts.path });
    return ok({ loggedOut: true });
  });

  app.get('/auth/me', async (req) => {
    const p = principal(req);
    if (!p.userId) throw unauthorized('API keys have no user profile');
    return ok(await deps.auth.me(p.userId));
  });

  // ---- my sessions
  app.get('/auth/sessions', async (req) => ok(await deps.auth.listSessions(me(req), req.cookies.rt)));
  app.delete('/auth/sessions/:id', async (req) => {
    if (!(await deps.store.platform.auth.revokeSessionOf(me(req), (req.params as { id: string }).id))) throw notFound('Session not found');
    await audit(deps, req, { action: 'auth.session_revoke', entity: 'Session', entityId: (req.params as { id: string }).id });
    return ok({ revoked: true });
  });
  app.post('/auth/logout-all', async (req, reply) => {
    await deps.store.platform.auth.revokeAllForUser(me(req));
    reply.clearCookie('rt', { path: cookieOpts.path });
    await audit(deps, req, { action: 'auth.logout_all', entity: 'User', entityId: me(req) });
    return ok({ loggedOut: true });
  });

  // ---- password
  app.post('/auth/password', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const b = parse(passwordBody, req.body);
    await deps.auth.changePassword(me(req), b.currentPassword, b.newPassword, req.cookies.rt);
    await audit(deps, req, { action: 'auth.password_change', entity: 'User', entityId: me(req) });
    return ok({ changed: true });
  });

  // ---- two-factor authentication
  app.get('/auth/mfa', async (req) => ok(await deps.auth.mfaStatus(me(req))));
  app.post('/auth/mfa/setup', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => ok(await deps.auth.mfaSetup(me(req))));
  app.post('/auth/mfa/enable', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') }), req.body);
    const r = await deps.auth.mfaEnable(me(req), code);
    await audit(deps, req, { action: 'auth.mfa_enable', entity: 'User', entityId: me(req) });
    return ok(r);
  });
  app.post('/auth/mfa/disable', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const b = parse(mfaDisableBody, req.body);
    await deps.auth.mfaDisable(me(req), b.password, { code: b.code, recoveryCode: b.recoveryCode });
    await audit(deps, req, { action: 'auth.mfa_disable', entity: 'User', entityId: me(req) });
    return ok({ disabled: true });
  });
}
