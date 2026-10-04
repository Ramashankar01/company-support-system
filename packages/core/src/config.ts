export interface AppConfig {
  jwtSecret: string;
  encryptionKey: string;
  accessTtlSeconds: number;
  refreshTtlDays: number;
  maxFailedLogins: number;
  lockMinutes: number;
  allowPrivateWebhooks: boolean;
  isProd: boolean;
  /** Older keys still accepted for decryption while rotating ENCRYPTION_KEY. */
  previousEncryptionKeys: string[];
  /** Fastify `trustProxy`: false, a hop count, or a comma-separated list of proxy addresses/CIDRs. Never `true` blindly: that lets clients spoof their IP. */
  trustProxy: boolean | number | string[];
  /** Origins allowed to call cookie-authenticated endpoints from a browser. Empty = same host only. */
  allowedOrigins: string[];
  /** Requests per minute per signed-in user or API key. */
  ratePerPrincipalPerMinute: number;
  /** Requests per minute per client IP address (the coarse, pre-authentication limit). */
  ratePerIpPerMinute: number;
  /** Sign-in attempts and token refreshes per minute per client IP. */
  loginRatePerMinute: number;
  refreshRatePerMinute: number;
  metricsToken: string | null;
  /** Serve the interactive /docs page. On by default in development, off in production unless ENABLE_API_DOCS=true. */
  enableApiDocs: boolean;
  /** Platform-level default AI credentials (optional). Tenants may bring their own key. */
  groqApiKey: string | null;
  groqModel: string;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  const isProd = env.NODE_ENV === 'production';
  const jwtSecret = env.JWT_SECRET ?? '';
  const encryptionKey = env.ENCRYPTION_KEY ?? '';
  if (isProd && (jwtSecret.length < 32 || encryptionKey.length !== 64)) {
    throw new Error('JWT_SECRET (>=32 chars) and ENCRYPTION_KEY (64 hex chars) are required in production');
  }
  return {
    jwtSecret: jwtSecret || 'dev-only-insecure-jwt-secret-change-me-0000',
    // dev fallback key so local setup works out of the box; never used in production (checked above)
    encryptionKey: encryptionKey || '0'.repeat(64),
    accessTtlSeconds: Number(env.ACCESS_TOKEN_TTL_SECONDS ?? 900),
    refreshTtlDays: Number(env.REFRESH_TOKEN_TTL_DAYS ?? 14),
    maxFailedLogins: Number(env.MAX_FAILED_LOGINS ?? 5),
    lockMinutes: Number(env.LOCK_MINUTES ?? 15),
    allowPrivateWebhooks: env.ALLOW_PRIVATE_WEBHOOKS === 'true' || !isProd,
    isProd,
    previousEncryptionKeys: (env.ENCRYPTION_KEY_PREVIOUS ?? '').split(',').map((k) => k.trim()).filter(Boolean),
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    allowedOrigins: (env.ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean),
    ratePerPrincipalPerMinute: Number(env.RATE_PER_PRINCIPAL_PER_MINUTE ?? 600),
    ratePerIpPerMinute: Number(env.RATE_PER_IP_PER_MINUTE ?? 300),
    loginRatePerMinute: Number(env.RATE_LOGIN_PER_MINUTE ?? 10),
    refreshRatePerMinute: Number(env.RATE_REFRESH_PER_MINUTE ?? 30),
    metricsToken: env.METRICS_TOKEN?.trim() || null,
    enableApiDocs: env.ENABLE_API_DOCS ? env.ENABLE_API_DOCS === 'true' : !isProd,
    groqApiKey: env.GROQ_API_KEY?.trim() || null,
    groqModel: env.GROQ_MODEL?.trim() || 'openai/gpt-oss-20b',
  };
}

function parseTrustProxy(v: string | undefined): boolean | number | string[] {
  if (!v || v === 'false') return false;
  if (/^\d+$/.test(v)) return Number(v);
  return v.split(',').map((x) => x.trim()).filter(Boolean);
}

/** Risky-but-legal settings, for the startup log. Hard errors (missing secrets in production) are thrown by loadConfig instead. */
export function configWarnings(cfg: AppConfig, env: Record<string, string | undefined> = process.env): string[] {
  const w: string[] = [];
  if (!cfg.isProd) {
    if (!env.JWT_SECRET) w.push('JWT_SECRET is not set: using an insecure development secret. Never run like this in production.');
    if (!env.ENCRYPTION_KEY) w.push('ENCRYPTION_KEY is not set: using an all-zero development key, so stored secrets are effectively unencrypted.');
    return w;
  }
  if (cfg.trustProxy === false) w.push('TRUST_PROXY is not set: if this runs behind a reverse proxy, every client will appear to have the proxy\'s IP and per-IP limits and audit IPs will be wrong.');
  if (cfg.allowedOrigins.length === 0) w.push('ALLOWED_ORIGINS is not set: browser requests to cookie endpoints must match the public host. Set it to your site origin(s).');
  if (cfg.allowPrivateWebhooks) w.push('ALLOW_PRIVATE_WEBHOOKS=true: webhooks and AI endpoints may target private network addresses (SSRF risk).');
  if (!cfg.metricsToken) w.push('METRICS_TOKEN is not set: the /metrics endpoint is disabled.');
  if ((env.DATABASE_URL ?? 'file:').startsWith('file:')) w.push('SQLite in production: fine for a single node, but use PostgreSQL for several nodes or heavy write load.');
  if (cfg.previousEncryptionKeys.length > 0) w.push('ENCRYPTION_KEY_PREVIOUS is set: finish the key rotation (npm run rotate-key) and then remove it.');
  return w;
}
