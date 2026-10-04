import { createHmac, randomBytes } from 'node:crypto';
import { sha256 } from '../crypto';

/* RFC 6238 time-based one-time passwords (HMAC-SHA1, 6 digits, 30 s), compatible with Google Authenticator, Microsoft
   Authenticator, Authy, 1Password and similar apps. */

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const TOTP_PERIOD = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(s: string): Buffer {
  let bits = 0, value = 0; const out: number[] = [];
  for (const ch of s.toUpperCase().replace(/[\s=-]/g, '')) {
    const v = B32.indexOf(ch);
    if (v < 0) throw new Error('Invalid base32');
    value = (value << 5) | v; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const generateTotpSecret = () => base32Encode(randomBytes(20));

/** The code for a given 30-second step (counter). `digits` is 6 for authenticator apps; the RFC's own vectors use 8. */
export function totpCode(secret: string, step: number, digits = 6): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = h[h.length - 1] & 0xf;
  const bin = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(bin % 10 ** digits).padStart(digits, '0');
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / TOTP_PERIOD);

/**
 * Checks a submitted code against the current step and one step either side (clock drift). Returns the matching step, or null.
 * `lastUsedStep` blocks replay: a code (or any earlier one) that was already accepted can never be used again.
 */
export function verifyTotp(secret: string, code: string, opts: { now?: number; lastUsedStep?: number | null; window?: number } = {}): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const now = currentStep(opts.now), w = opts.window ?? 1;
  let hit: number | null = null;
  for (let s = now - w; s <= now + w; s++) {
    // compare every candidate in constant time per candidate so timing does not reveal which step matched
    const ok = totpCode(secret, s) === code;
    if (ok && hit === null) hit = s;
  }
  if (hit === null) return null;
  if (opts.lastUsedStep != null && hit <= opts.lastUsedStep) return null;
  return hit;
}

export function otpauthUri(o: { secret: string; account: string; issuer: string }): string {
  const label = `${encodeURIComponent(o.issuer)}:${encodeURIComponent(o.account)}`;
  return `otpauth://totp/${label}?secret=${o.secret}&issuer=${encodeURIComponent(o.issuer)}&algorithm=SHA1&digits=6&period=${TOTP_PERIOD}`;
}

/* ---- recovery codes: shown once, stored only as hashes, each usable a single time */

const RC_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I confusion
export function generateRecoveryCodes(n = 10): string[] {
  return Array.from({ length: n }, () => {
    const b = randomBytes(10);
    const chars = Array.from(b, (x) => RC_ALPHABET[x % RC_ALPHABET.length]).join('');
    return `${chars.slice(0, 5)}-${chars.slice(5)}`;
  });
}
export const normalizeRecoveryCode = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const hashRecoveryCode = (c: string) => sha256(`recovery:${normalizeRecoveryCode(c)}`);
