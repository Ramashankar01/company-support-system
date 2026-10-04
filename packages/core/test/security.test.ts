import { describe, expect, it } from 'vitest';
import { base32Decode, base32Encode, currentStep, generateRecoveryCodes, generateTotpSecret, hashRecoveryCode, normalizeRecoveryCode, otpauthUri, totpCode, verifyTotp } from '../src/auth/totp';
import { decryptAny, encrypt } from '../src/crypto';
import { assertPublicHost, isPrivateAddress } from '../src/netguard';
import { TokenBucketLimiter } from '../src/rateLimit';
import { loadConfig } from '../src/config';

describe('TOTP (RFC 6238)', () => {
  const rfcSecret = base32Encode(Buffer.from('12345678901234567890')); // the RFC's SHA-1 test secret
  it('matches the official test vectors', () => {
    // RFC 6238 appendix B, SHA-1, 8 digits: T=59 -> 94287082, T=1111111109 -> 07081804, T=1111111111 -> 14050471, T=1234567890 -> 89005924, T=2000000000 -> 69279037
    const at = (t: number, digits: number) => totpCode(rfcSecret, Math.floor(t / 30), digits);
    expect(at(59, 8)).toBe('94287082');
    expect(at(1111111109, 8)).toBe('07081804');
    expect(at(1111111111, 8)).toBe('14050471');
    expect(at(1234567890, 8)).toBe('89005924');
    expect(at(2000000000, 8)).toBe('69279037');
    expect(at(59, 6)).toBe('287082'); // what an authenticator app shows
  });
  it('round-trips base32 and rejects bad input', () => {
    const raw = Buffer.from([0, 1, 2, 250, 251, 252, 253, 254, 255, 7]);
    expect(base32Decode(base32Encode(raw))).toEqual(raw);
    expect(base32Decode('mfrg gzdf-mzts')).toEqual(base32Decode('MFRGGZDFMZTS')); // case, spaces, dashes ignored
    expect(() => base32Decode('not*base32!')).toThrow();
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
  it('accepts the current code and one step of clock drift, nothing more', () => {
    const secret = generateTotpSecret(), now = 1_900_000_000_000, step = currentStep(now);
    expect(verifyTotp(secret, totpCode(secret, step), { now })).toBe(step);
    expect(verifyTotp(secret, totpCode(secret, step - 1), { now })).toBe(step - 1);
    expect(verifyTotp(secret, totpCode(secret, step + 1), { now })).toBe(step + 1);
    expect(verifyTotp(secret, totpCode(secret, step + 2), { now })).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step - 3), { now })).toBeNull();
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 456']) expect(verifyTotp(secret, bad, { now })).toBeNull();
  });
  it('refuses a code that was already used (replay), and any older one', () => {
    const secret = generateTotpSecret(), now = 1_900_000_000_000, step = currentStep(now);
    const code = totpCode(secret, step);
    expect(verifyTotp(secret, code, { now, lastUsedStep: step - 1 })).toBe(step);
    expect(verifyTotp(secret, code, { now, lastUsedStep: step })).toBeNull();
    expect(verifyTotp(secret, totpCode(secret, step - 1), { now, lastUsedStep: step })).toBeNull();
  });
  it('builds an otpauth link authenticator apps understand', () => {
    const u = otpauthUri({ secret: 'ABCDEFGH', account: 'ann@example.com', issuer: 'Support Platform' });
    expect(u).toBe('otpauth://totp/Support%20Platform:ann%40example.com?secret=ABCDEFGH&issuer=Support%20Platform&algorithm=SHA1&digits=6&period=30');
  });
  it('makes unique, readable recovery codes that are stored only as hashes', () => {
    const codes = generateRecoveryCodes();
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/);
    expect(hashRecoveryCode(codes[0])).toBe(hashRecoveryCode(codes[0].toLowerCase().replace('-', ' ')));
    expect(hashRecoveryCode(codes[0])).not.toBe(hashRecoveryCode(codes[1]));
    expect(hashRecoveryCode(codes[0])).not.toContain(normalizeRecoveryCode(codes[0]));
  });
});

describe('encryption key rotation', () => {
  const oldKey = 'aa'.repeat(32), newKey = 'bb'.repeat(32);
  it('reads data written under an older key while the new key is current', () => {
    const blob = encrypt('whsec_secret', oldKey);
    expect(decryptAny(blob, [newKey, oldKey])).toBe('whsec_secret');
    expect(decryptAny(encrypt('x', newKey), [newKey, oldKey])).toBe('x');
  });
  it('fails loudly when no key matches', () => {
    expect(() => decryptAny(encrypt('x', oldKey), [newKey])).toThrow();
    expect(() => decryptAny(encrypt('x', oldKey), [])).toThrow();
  });
  it('config accepts a comma-separated list of previous keys', () => {
    const cfg = loadConfig({ ENCRYPTION_KEY_PREVIOUS: ` ${oldKey} , ${'cc'.repeat(32)} ` });
    expect(cfg.previousEncryptionKeys).toEqual([oldKey, 'cc'.repeat(32)]);
    expect(loadConfig({}).previousEncryptionKeys).toEqual([]);
  });
});

describe('network guard', () => {
  it('recognises private, loopback, link-local and metadata addresses', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '0.0.0.0', '100.64.0.1', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '::ffff:127.0.0.1', 'not-an-ip'])
      expect(isPrivateAddress(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.15.0.1', '172.32.0.1', '93.184.216.34', '2606:4700:4700::1111', '::ffff:8.8.8.8'])
      expect(isPrivateAddress(ip), ip).toBe(false);
  });
  it('blocks hostnames that merely RESOLVE to private addresses', async () => {
    const dns = (map: Record<string, string[]>) => async (h: string) => { if (!map[h]) throw new Error('ENOTFOUND'); return map[h]; };
    await expect(assertPublicHost('https://evil.example/hook', dns({ 'evil.example': ['169.254.169.254'] }))).rejects.toThrow(/private/);
    await expect(assertPublicHost('https://mixed.example', dns({ 'mixed.example': ['93.184.216.34', '10.0.0.5'] }))).rejects.toThrow(/private/); // one bad answer is enough
    await expect(assertPublicHost('https://ok.example', dns({ 'ok.example': ['93.184.216.34'] }))).resolves.toBeUndefined();
    await expect(assertPublicHost('https://gone.example', dns({}))).rejects.toThrow(/resolved/);
    await expect(assertPublicHost('https://empty.example', dns({ 'empty.example': [] }))).rejects.toThrow();
  });
  it('checks literal IP hosts without a lookup', async () => {
    const never = async () => { throw new Error('should not resolve'); };
    await expect(assertPublicHost('http://127.0.0.1:8080/x', never)).rejects.toThrow(/not allowed/);
    await expect(assertPublicHost('http://[::1]/x', never)).rejects.toThrow(/not allowed/);
    await expect(assertPublicHost('http://8.8.8.8/x', never)).resolves.toBeUndefined();
  });
});

describe('per-principal rate limiter', () => {
  it('allows a burst up to capacity, then refuses until tokens refill', () => {
    const l = new TokenBucketLimiter(3, 1);
    const t0 = 1_000_000;
    expect([1, 2, 3].map(() => l.consume('u', t0).allowed)).toEqual([true, true, true]);
    const denied = l.consume('u', t0);
    expect(denied).toMatchObject({ allowed: false, remaining: 0 });
    expect(denied.retryAfterSeconds).toBe(1);
    expect(l.consume('u', t0 + 1100).allowed).toBe(true); // one token back after ~1 s
    expect(l.consume('u', t0 + 1100).allowed).toBe(false);
  });
  it('keeps keys independent and never exceeds capacity after long idle periods', () => {
    const l = new TokenBucketLimiter(2, 10);
    l.consume('a', 0); l.consume('a', 0);
    expect(l.consume('a', 0).allowed).toBe(false);
    expect(l.consume('b', 0).allowed).toBe(true);
    const later = 10_000_000;
    expect([l.consume('a', later).allowed, l.consume('a', later).allowed, l.consume('a', later).allowed]).toEqual([true, true, false]);
  });
  it('bounds memory when flooded with unique keys', () => {
    const l = new TokenBucketLimiter(5, 1, 100);
    for (let i = 0; i < 1000; i++) l.consume(`k${i}`, i);
    expect(l.size).toBeLessThanOrEqual(100);
  });
});
