'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Headset, Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '@/components/auth';
import { ApiError, isAppPath, type Session } from '@/lib/api';
import { canAccess } from '@/lib/access';
import { Alert, Spinner } from '@/components/ui';

/** Where to go after signing in: the page the person was trying to reach (if their role may open it), otherwise their own home. */
function destination(s: Session): string {
  try {
    const next = new URLSearchParams(window.location.search).get('next');
    if (next && isAppPath(next) && !next.startsWith('/login') && canAccess(next, (p) => s.permissions.includes(p), s)) return next;
  } catch { /* fall through */ }
  return s.redirectTo;
}

function Brand({ light }: { light?: boolean }) {
  return <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><span className="logo" aria-hidden><Headset size={18} /></span><strong style={{ fontSize: 16, color: light ? '#fff' : undefined }}>Support Platform</strong></div>;
}

export default function LoginPage() {
  const { status, session, login, completeMfa } = useAuth();
  const router = useRouter();
  const [tenant, setTenant] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [mfaToken, setMfaToken] = useState<string | null>(null);
  const [useRecovery, setUseRecovery] = useState(false);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    document.title = 'Sign in';
    const q = new URLSearchParams(window.location.search);
    setExpired(q.get('expired') === '1');
    try { const t = localStorage.getItem('last-org'); if (t) setTenant(t); } catch { /* optional convenience */ }
  }, []);

  // Already signed in (e.g. valid refresh cookie): go straight to the role's dashboard.
  useEffect(() => { if (status === 'authed' && session) router.replace(destination(session)); }, [status, session, router]);

  const fail = (err: unknown) => {
    setError(err instanceof ApiError ? (err.status === 429 ? 'Too many attempts. Wait a minute and try again.' : err.message) : 'Cannot reach the server. Check your connection and try again.');
    setBusy(false);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const s = await login({ email: email.trim(), password, tenant: tenant.trim() || undefined });
      try { if (tenant.trim()) localStorage.setItem('last-org', tenant.trim()); else localStorage.removeItem('last-org'); } catch { /* ignore */ }
      if ('mfaRequired' in s) { setMfaToken(s.mfaToken); setPassword(''); setBusy(false); return; }
      router.replace(destination(s));
    } catch (err) { fail(err); }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (!mfaToken) return;
    setBusy(true); setError(null);
    try {
      const s = await completeMfa({ mfaToken, ...(useRecovery ? { recoveryCode: code.trim() } : { code: code.replace(/\s/g, '') }) });
      router.replace(destination(s));
    } catch (err) {
      // the five-minute challenge may have expired: send the person back to the start
      if (err instanceof ApiError && /expired|start again/i.test(err.message)) { setMfaToken(null); setCode(''); }
      fail(err);
    }
  }

  return (
    <div className="auth">
      <aside className="auth-aside" aria-hidden={false}>
        <Brand light />
        <div>
          <h2>Support that keeps every customer in the loop.</h2>
          <p>One workspace for tickets, service levels, a help centre and an AI assistant that helps your team answer faster.</p>
          <ul className="auth-points">
            <li><Sparkles size={18} aria-hidden /><span>Suggested replies and early warnings when a customer is getting frustrated</span></li>
            <li><ShieldCheck size={18} aria-hidden /><span>Each organisation’s data is kept completely separate</span></li>
            <li><Lock size={18} aria-hidden /><span>Two-step verification and per-device sign-out</span></li>
          </ul>
        </div>
        <small style={{ opacity: .7 }}>Customers, agents, managers and administrators all sign in here.</small>
      </aside>

      <main className="auth-main" id="main">
        <div className="auth-card">
          <div className="brand-mobile"><Brand /></div>
          {mfaToken ? (
            <form onSubmit={submitCode} noValidate={false}>
              <h1>Two-step verification</h1>
              <p className="muted">{useRecovery ? 'Enter one of your saved recovery codes. Each one works once.' : 'Open your authenticator app and enter the 6-digit code.'}</p>
              <div className="card">
                <label htmlFor="code" style={{ marginTop: 0 }}>{useRecovery ? 'Recovery code' : 'Verification code'}</label>
                <input id="code" required autoFocus value={code} onChange={(e) => setCode(e.target.value)} autoComplete="one-time-code" inputMode={useRecovery ? 'text' : 'numeric'}
                  maxLength={useRecovery ? 20 : 7} pattern={useRecovery ? undefined : '[0-9 ]{6,7}'} placeholder={useRecovery ? 'XXXXX-XXXXX' : '123 456'} style={{ fontSize: 18, letterSpacing: useRecovery ? 1 : 4, textAlign: 'center' }} />
                {error && <div className="mt-sm"><Alert>{error}</Alert></div>}
                <button className="primary btn-block" style={{ marginTop: 16 }} disabled={busy}>{busy ? <><Spinner />Checking…</> : 'Verify and sign in'}</button>
                <div className="row spread mt">
                  <button type="button" className="ghost sm" onClick={() => { setUseRecovery(!useRecovery); setCode(''); setError(null); }}>{useRecovery ? 'Use authenticator code' : 'Use a recovery code'}</button>
                  <button type="button" className="ghost sm" onClick={() => { setMfaToken(null); setCode(''); setError(null); }}>Back</button>
                </div>
              </div>
            </form>
          ) : (
            <form onSubmit={submit}>
              <h1>Welcome back</h1>
              <p className="muted">Sign in to your support workspace.</p>
              <div className="card">
                {expired && <div style={{ marginBottom: 12 }}><Alert kind="info">Your session ended. Please sign in again to continue.</Alert></div>}
                <label htmlFor="tenant" style={{ marginTop: 0 }}>Organisation <span className="opt muted">(optional)</span></label>
                <input id="tenant" value={tenant} onChange={(e) => setTenant(e.target.value)} placeholder="e.g. demo-retail" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" aria-describedby="tenant-hint" />
                <div id="tenant-hint" className="field-hint">The short name of your company. Platform administrators leave this empty.</div>
                <label htmlFor="email">Email</label>
                <input id="email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} />
                <label htmlFor="password">Password</label>
                <div className="input-group">
                  <input id="password" type={show ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />
                  <button type="button" onClick={() => setShow(!show)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>{show ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}</button>
                </div>
                {error && <div className="mt-sm"><Alert>{error}</Alert></div>}
                <button className="primary btn-block" style={{ marginTop: 18 }} disabled={busy}>{busy ? <><Spinner />Signing in…</> : 'Sign in'}</button>
              </div>
              <p className="field-hint" style={{ textAlign: 'center', marginTop: 16 }}>Forgot your password? Ask an administrator of your organisation to reset it.</p>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
