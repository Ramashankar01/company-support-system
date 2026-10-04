import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const newId = (): string => randomUUID();
export const sha256 = (s: string): string => createHash('sha256').update(s).digest('hex');
export const randomToken = (bytes = 32): string => randomBytes(bytes).toString('base64url');

function key(hex: string): Buffer {
  const k = Buffer.from(hex, 'hex');
  if (k.length !== 32) throw new Error('ENCRYPTION_KEY must be 32 bytes (64 hex chars)');
  return k;
}

/** AES-256-GCM. Output: base64(iv).base64(tag).base64(ciphertext). Key source is swappable for a KMS later. */
export function encrypt(plain: string, keyHex: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(keyHex), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}

export function decrypt(payload: string, keyHex: string): string {
  const [iv, tag, enc] = payload.split('.').map((p) => Buffer.from(p, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(keyHex), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}

export function hmacSign(secret: string, body: string): string {
  return createHmac('sha256', secret).update(body).digest('hex');
}

export function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Decrypts with the current key first and then any previous keys, so a key can be rotated without downtime:
 * set the new key as ENCRYPTION_KEY, keep the old one in ENCRYPTION_KEY_PREVIOUS, run the rotation script, then drop the old key.
 * AES-GCM authenticates the data, so a wrong key fails loudly instead of returning garbage.
 */
export function decryptAny(payload: string, keys: string[]): string {
  let last: unknown;
  for (const k of keys) {
    try { return decrypt(payload, k); } catch (e) { last = e; }
  }
  throw last instanceof Error ? last : new Error('Unable to decrypt');
}
