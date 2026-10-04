import tls from 'node:tls';

/**
 * Adds the operating system's trusted CA certificates to Node's built-in set, with certificate verification
 * still fully ON. Needed on networks where a corporate TLS-inspecting proxy re-signs outbound HTTPS with a
 * company root CA that is installed in the OS store but unknown to Node (symptom: SELF_SIGNED_CERT_IN_CHAIN).
 * Never disable verification instead: provider API keys travel over these connections.
 * Requires Node >= 24.5; returns false (and changes nothing) if unsupported or if TRUST_SYSTEM_CA=false.
 */
export function trustSystemCertificates(env: Record<string, string | undefined> = process.env): boolean {
  if (env.TRUST_SYSTEM_CA === 'false') return false;
  try {
    const t = tls as unknown as { getCACertificates?: (type: string) => string[]; setDefaultCACertificates?: (certs: string[]) => void };
    if (typeof t.getCACertificates !== 'function' || typeof t.setDefaultCACertificates !== 'function') return false;
    t.setDefaultCACertificates([...t.getCACertificates('default'), ...t.getCACertificates('system')]);
    return true;
  } catch {
    return false;
  }
}
