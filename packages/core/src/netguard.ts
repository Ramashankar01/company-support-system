import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { badRequest } from './errors';

/** True for any address a public internet service should never be asked to reach (loopback, private, link-local, metadata, CGNAT...). */
export function isPrivateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v); // IPv4-mapped IPv6
  if (mapped) return isPrivateAddress(mapped[1]);
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  if (isIP(v) === 6) {
    return v === '::' || v === '::1' || /^f[cd][0-9a-f]{2}:/.test(v) || /^fe[89ab][0-9a-f]:/.test(v) || /^ff/.test(v) || v.startsWith('64:ff9b:') || v.startsWith('2001:db8');
  }
  return true; // not a valid address: refuse
}

export type Resolver = (hostname: string) => Promise<string[]>;
const systemResolver: Resolver = async (h) => (await lookup(h, { all: true })).map((r) => r.address);

/**
 * Resolves a hostname and refuses it if ANY address it points to is private. This closes the gap left by checking only the
 * literal host in a URL: "attacker.example" resolving to 169.254.169.254 or 10.x is caught here, at the moment of use.
 * It cannot stop a DNS answer that changes between this check and the connection (rebinding); the complete fix for that is
 * network-level egress filtering, which the deployment guide recommends.
 */
export async function assertPublicHost(urlOrHost: string, resolve: Resolver = systemResolver): Promise<void> {
  let host = urlOrHost;
  try { host = new URL(urlOrHost).hostname; } catch { /* already a bare host */ }
  host = host.replace(/^\[|\]$/g, '');
  if (isIP(host)) { if (isPrivateAddress(host)) throw badRequest('That address is not allowed'); return; }
  let addrs: string[];
  try { addrs = await resolve(host); } catch { throw badRequest('The host name could not be resolved'); }
  if (addrs.length === 0 || addrs.some(isPrivateAddress)) throw badRequest('That host resolves to a private address and is not allowed');
}
