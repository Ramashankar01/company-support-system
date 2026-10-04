import { defaultLanding } from '@/lib/access';

export interface Session {
  user: { id: string; email: string; name: string; isPlatformAdmin: boolean };
  tenant: { id: string; slug: string; name: string; branding: Record<string, unknown> } | null;
  roles: { id: string; name: string }[];
  permissions: string[];
  redirectTo: string;
}

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) {
    super(message);
  }
}

/** A landing page must be a path inside this app. '//host' would leave the site and '/' is not a page of its own. */
export const isAppPath = (p: unknown): p is string => typeof p === 'string' && /^\/(?!\/)[A-Za-z0-9/_\-[\]]+$/.test(p);

// The access token lives only in memory (never localStorage). The refresh token is an httpOnly cookie the page cannot read.
let accessToken: string | null = null;
let refreshing: Promise<Session | null> | null = null;
let onExpired: (() => void) | null = null;

/** The app registers one handler: called when the server no longer accepts the session (signed out elsewhere, expired, tenant suspended). */
export function setSessionExpiredHandler(fn: (() => void) | null) { onExpired = fn; }

function adopt(body: { data: Session & { accessToken: string } }): Session {
  accessToken = body.data.accessToken;
  const { accessToken: _t, ...session } = body.data as Session & { accessToken: string; expiresIn?: number };
  const s = session as Session;
  return { ...s, redirectTo: isAppPath(s.redirectTo) ? s.redirectTo : defaultLanding(s) };
}

/** Browser tabs share one refresh cookie and every refresh rotates it, so tabs must take turns: a second tab replaying the old token would look like theft. */
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  // the DOM typings wrap a promise-returning callback twice; at runtime the lock's result is the callback's promise, flattened
  return locks ? (locks.request('cs-refresh', fn) as unknown as Promise<T>) : fn();
}

/** Single in-flight refresh: concurrent callers share it, because a rotated refresh token can only be used once. */
export function refreshSession(): Promise<Session | null> {
  refreshing ??= exclusive(() => fetch('/api/v1/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    .then(async (r) => (r.ok ? adopt(await r.json()) : (accessToken = null))))
    .catch(() => null)
    .finally(() => { refreshing = null; });
  return refreshing as Promise<Session | null>;
}

/** Returned instead of a session when the account has two-factor authentication on. */
export interface MfaChallenge { mfaRequired: true; mfaToken: string }

export async function login(input: { email: string; password: string; tenant?: string }): Promise<Session | MfaChallenge> {
  const r = await fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Login failed');
  if (body?.data?.mfaRequired) return { mfaRequired: true, mfaToken: body.data.mfaToken };
  return adopt(body);
}

export async function loginMfa(input: { mfaToken: string; code?: string; recoveryCode?: string }): Promise<Session> {
  const r = await fetch('/api/v1/auth/login/mfa', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Verification failed');
  return adopt(body);
}

/** Ends the session here and on the server. Resolves false when the server could not be reached: the cookie is then still valid. */
export async function logout(): Promise<boolean> {
  accessToken = null;
  try {
    const r = await fetch('/api/v1/auth/logout', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    return r.ok || r.status === 401;
  } catch { return false; }
}

/** Runs a request with the access token; on 401 refreshes once and retries. If the refresh fails the session is over: tell the app. */
async function authed(run: () => Promise<Response>): Promise<Response> {
  let r = await run();
  if (r.status === 401) {
    if (await refreshSession()) r = await run();
    else { accessToken = null; onExpired?.(); }
  }
  return r;
}
const bearer = (): Record<string, string> => (accessToken ? { authorization: `Bearer ${accessToken}` } : {});

export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown } = {}): Promise<{ data: T; meta?: { total?: number } }> {
  const r = await authed(() =>
    fetch(`/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: { 'content-type': 'application/json', ...bearer() },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    }));
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Request failed', body?.error?.details);
  return body;
}

/** Uploads a file as a raw body (application/octet-stream). The filename travels in the query string. */
export async function uploadFile(path: string, file: File, query: Record<string, string> = {}) {
  const qs = new URLSearchParams({ filename: file.name, ...query }).toString();
  const r = await authed(() => fetch(`/api/v1${path}?${qs}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', ...bearer() }, body: file }));
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, body?.error?.code ?? 'error', body?.error?.message ?? 'Upload failed', body?.error?.details);
  return body;
}

/** Downloads through fetch so the Authorization header is sent, then hands the blob to the browser. */
export async function downloadFile(path: string, filename: string) {
  const r = await authed(() => fetch(`/api/v1${path}`, { headers: bearer() }));
  if (!r.ok) throw new ApiError(r.status, 'error', 'Download failed');
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
