'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Download, ExternalLink, Eye, EyeOff, LogOut, Monitor, ShieldCheck, Smartphone } from 'lucide-react';
import { ApiError, api } from '@/lib/api';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { useAuth } from '@/components/auth';
import { Alert, PageHead, Skeleton, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface SessionRow { id: string; ip: string | null; userAgent: string | null; createdAt: string; current: boolean }
interface MfaStatus { enabled: boolean; recoveryCodesLeft: number }
interface MfaSetup { secret: string; otpauthUri: string }

/** A friendly device label from the browser's user-agent string. Display only. */
function device(ua: string | null): { label: string; mobile: boolean } {
  if (!ua) return { label: 'Unknown device', mobile: false };
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return { label: `${browser}${os ? ` on ${os}` : ''}`, mobile: /Android|iPhone|iPad/.test(ua) };
}

/** The same rule the server enforces, so people hear about it before they submit. */
const PASSWORD_RULE = 'At least 10 characters, with an upper case letter, a lower case letter and a digit.';
function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'Add an upper case letter, a lower case letter and a digit.';
  return null;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch { return false; }
}

export default function SecurityPage() {
  return (
    <>
      <PageHead title="Account security" sub="Your password, two-step verification and signed-in devices" />
      <div className="narrow-col stack">
        <PasswordCard />
        <MfaCard />
        <SessionsCard />
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ shared field */

/** A password field with a show/hide toggle. The error and hint are tied to the input for screen readers. */
function PasswordField({ id, label, value, onChange, onBlur, autoComplete, error, hint }: {
  id: string; label: string; value: string; onChange(v: string): void; onBlur?: () => void; autoComplete: string; error?: string; hint?: string;
}) {
  const [show, setShow] = useState(false);
  const described = [hint ? `${id}-hint` : '', error ? `${id}-err` : ''].filter(Boolean).join(' ') || undefined;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="input-group">
        <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} autoCapitalize="off" spellCheck={false} value={value}
          onChange={(e) => onChange(e.target.value)} onBlur={onBlur} aria-invalid={!!error} aria-describedby={described} />
        <button type="button" aria-label={`Show ${label.toLowerCase()}`} aria-pressed={show} onClick={() => setShow((s) => !s)}>{show ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}</button>
      </div>
      {error && <div id={`${id}-err`} className="field-err" role="alert">{error}</div>}
      {hint && <div id={`${id}-hint`} className="field-hint">{hint}</div>}
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ password */

type PwErrors = { current?: string; next?: string; again?: string };

function PasswordCard() {
  const ui = useUi();
  const [f, setF] = useState({ current: '', next: '', again: '' });
  const [errors, setErrors] = useState<PwErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const validate = (v: typeof f): PwErrors => ({
    current: v.current ? undefined : 'Enter your current password.',
    next: passwordProblem(v.next) ?? (v.next === v.current ? 'Choose a password different from your current one.' : undefined),
    again: v.again !== v.next ? 'The two new passwords do not match.' : undefined,
  });
  const edit = (k: keyof typeof f, v: string) => { setF((s) => ({ ...s, [k]: v })); setErrors((e) => ({ ...e, [k]: undefined, ...(k === 'next' ? { again: undefined } : {}) })); setDone(false); setFormError(null); };
  const check = (k: keyof PwErrors) => { if (f[k]) setErrors((e) => ({ ...e, [k]: validate(f)[k] })); };

  async function submit(e: FormEvent) {
    e.preventDefault(); setDone(false); setFormError(null);
    const found = validate(f);
    setErrors(found);
    const first = (['current', 'next', 'again'] as const).find((k) => found[k]);
    if (first) { document.getElementById({ current: 'pw-current', next: 'pw-new', again: 'pw-again' }[first])?.focus(); return; }
    setBusy(true);
    try {
      await api('/auth/password', { method: 'POST', body: { currentPassword: f.current, newPassword: f.next } });
      setF({ current: '', next: '', again: '' }); setErrors({}); setDone(true);
      ui.ok('Password changed.');
    } catch (err) {
      const text = errorText(err);
      if (err instanceof ApiError && err.status === 401) { setErrors({ current: text }); document.getElementById('pw-current')?.focus(); }
      else if (err instanceof ApiError && err.status === 400) { setErrors({ next: text }); document.getElementById('pw-new')?.focus(); }
      else setFormError(text);
    }
    setBusy(false);
  }

  return (
    <form className="card" onSubmit={submit} noValidate aria-labelledby="pw-h">
      <h2 id="pw-h">Password</h2>
      <div className="muted">Choose a password you do not use anywhere else. Changing it signs you out on all your other devices; this one stays signed in.</div>
      <PasswordField id="pw-current" label="Current password" value={f.current} onChange={(v) => edit('current', v)} onBlur={() => check('current')} autoComplete="current-password" error={errors.current} />
      <PasswordField id="pw-new" label="New password" value={f.next} onChange={(v) => edit('next', v)} onBlur={() => check('next')} autoComplete="new-password" error={errors.next} hint={PASSWORD_RULE} />
      <PasswordField id="pw-again" label="Confirm new password" value={f.again} onChange={(v) => edit('again', v)} onBlur={() => check('again')} autoComplete="new-password" error={errors.again} />
      {formError && <div className="mt"><Alert kind="err">{formError}</Alert></div>}
      {done && <div className="mt"><Alert kind="ok" onClose={() => setDone(false)}>Your password was changed. Your other devices were signed out, and this one stays signed in.</Alert></div>}
      <div className="form-actions"><button type="submit" className="primary" disabled={busy}>{busy ? <><Spinner />Changing…</> : 'Change password'}</button></div>
    </form>
  );
}

/* ------------------------------------------------------------------------------------------------ two-step verification */

function MfaCard() {
  const ui = useUi();
  const { session } = useAuth();
  const status = useLoad(() => api<MfaStatus>('/auth/mfa'));
  // what we know after our own successful change, until the refreshed status arrives
  const [override, setOverride] = useState<boolean | null>(null);
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const [code, setCode] = useState('');
  const [codeErr, setCodeErr] = useState<string | null>(null);
  const [startErr, setStartErr] = useState<string | null>(null);
  const [disable, setDisable] = useState({ open: false, password: '', code: '', recovery: false });
  const [dErr, setDErr] = useState<{ password?: string; code?: string; form?: string }>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => { setOverride(null); }, [status.data]);
  // the recovery codes are shown once: warn before the tab is closed while they are on screen
  useEffect(() => {
    if (!codes) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [codes]);

  const info = status.data?.data;
  const ready = !!info && !status.error;
  const on = override ?? info?.enabled ?? false;

  async function start() {
    setBusy(true); setStartErr(null);
    try { setSetup((await api<MfaSetup>('/auth/mfa/setup', { method: 'POST', body: {} })).data); }
    catch (e) { setStartErr(errorText(e)); }
    setBusy(false);
  }
  function cancelSetup() { setSetup(null); setCode(''); setCodeErr(null); }

  async function enable(e: FormEvent) {
    e.preventDefault(); setCodeErr(null);
    const digits = code.replace(/\s/g, '');
    if (!/^\d{6}$/.test(digits)) { setCodeErr('Enter the 6-digit code shown in your authenticator app.'); document.getElementById('mfa-code')?.focus(); return; }
    setBusy(true);
    try {
      const r = await api<{ recoveryCodes: string[] }>('/auth/mfa/enable', { method: 'POST', body: { code: digits } });
      setCodes(r.data.recoveryCodes); setSaved(false); setSetup(null); setCode(''); setOverride(true); status.reload();
      ui.ok('Two-step verification is on. Save your recovery codes now.');
    } catch (err) { setCodeErr(errorText(err)); document.getElementById('mfa-code')?.focus(); }
    setBusy(false);
  }

  async function copy(text: string, what: string) {
    if (await copyText(text)) ui.ok('Copied');
    else ui.err(`Could not copy the ${what} automatically. Select it and copy it yourself${what === 'recovery codes' ? ', or use Download' : ''}.`);
  }
  function download() {
    if (!codes) return;
    const text = [`Recovery codes${session?.user.email ? ` for ${session.user.email}` : ''}`, `Created ${new Date().toLocaleString()}`, 'Each code can be used once if you lose access to your authenticator app.', 'Keep this file somewhere safe and private.', '', ...codes, ''].join('\n');
    try {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      const a = document.createElement('a');
      a.href = url; a.download = 'recovery-codes.txt'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      ui.ok('Recovery codes downloaded.');
    } catch { ui.err('The file could not be created. Copy the codes instead.'); }
  }

  async function turnOff(e: FormEvent) {
    e.preventDefault();
    const found: typeof dErr = {};
    if (!disable.password) found.password = 'Enter your password.';
    const entry = disable.code.trim();
    if (disable.recovery ? entry.length < 8 || entry.length > 20 : !/^\d{6}$/.test(entry.replace(/\s/g, ''))) found.code = disable.recovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code shown in your authenticator app.';
    setDErr(found);
    if (found.password || found.code) { document.getElementById(found.password ? 'mfa-off-pw' : 'mfa-off-code')?.focus(); return; }
    const yes = await ui.confirm({ title: 'Turn off two-step verification?', body: 'Your account will be protected by your password alone, and your remaining recovery codes stop working.', confirmLabel: 'Turn off', danger: true });
    if (!yes) return;
    setBusy(true);
    try {
      await api('/auth/mfa/disable', { method: 'POST', body: { password: disable.password, ...(disable.recovery ? { recoveryCode: entry } : { code: entry.replace(/\s/g, '') }) } });
      setDisable({ open: false, password: '', code: '', recovery: false }); setDErr({}); setOverride(false); status.reload();
      ui.ok('Two-step verification is off.');
    } catch (err) {
      const text = errorText(err);
      if (err instanceof ApiError && /code/i.test(err.message)) { setDErr({ code: text }); document.getElementById('mfa-off-code')?.focus(); }
      else if (err instanceof ApiError && err.status === 401) { setDErr({ password: text }); document.getElementById('mfa-off-pw')?.focus(); }
      else setDErr({ form: text });
    }
    setBusy(false);
  }

  const left = info?.recoveryCodesLeft ?? 0;
  const grouped = setup?.secret.match(/.{1,4}/g)?.join(' ') ?? '';

  return (
    <section className="card" aria-labelledby="mfa-h">
      <div className="row spread">
        <h2 id="mfa-h" className="row" style={{ margin: 0, gap: 8 }}><ShieldCheck size={18} aria-hidden />Two-step verification</h2>
        {ready && <span className={`badge ${on ? 'ok' : ''}`}>{on ? 'On' : 'Off'}</span>}
      </div>
      <div className="muted mt-sm">Adds a 6-digit code from an authenticator app (Microsoft Authenticator, Google Authenticator, Authy, 1Password…) when you sign in, so a stolen password alone is not enough.</div>

      {codes && (
        <div className="card soft mt" role="group" aria-labelledby="mfa-codes-h">
          <h3 id="mfa-codes-h">Save your recovery codes now</h3>
          <p style={{ marginBottom: 8 }}><strong>They are shown only once.</strong> Each code works one time if you lose your phone or cannot use your authenticator app. Once you leave this screen you cannot see them again.</p>
          <ul aria-label="Recovery codes" style={{ listStyle: 'none', margin: '8px 0', padding: 12, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '6px 16px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)', userSelect: 'all' }}>
            {codes.map((c) => <li key={c}><code style={{ fontSize: 15 }}>{c}</code></li>)}
          </ul>
          <div className="row">
            <button type="button" onClick={() => copy(codes.join('\n'), 'recovery codes')}><Copy size={16} aria-hidden />Copy</button>
            <button type="button" onClick={download}><Download size={16} aria-hidden />Download (.txt)</button>
          </div>
          <label className="perm" style={{ marginTop: 12 }}><input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I saved them in a safe place</label>
          <div className="form-actions" style={{ marginTop: 8 }}><button type="button" className="primary" disabled={!saved} onClick={() => { setCodes(null); setSaved(false); }}>Done</button></div>
        </div>
      )}

      {!ready && status.loading && !info && <div className="mt" role="status" aria-busy="true"><span className="sr-only">Checking two-step verification</span><Skeleton h={14} w="40%" /><Skeleton h={34} w={120} style={{ marginTop: 12 }} /></div>}
      {!ready && !(status.loading && !info) && !codes && (
        <div className="mt">
          <Alert kind="err">
            We could not check whether two-step verification is on{status.error ? `: ${status.error}` : '.'} The on/off controls stay hidden until we know.
            <button type="button" className="sm" style={{ marginLeft: 8 }} disabled={status.refreshing} onClick={status.reload}>{status.refreshing ? 'Retrying…' : 'Retry'}</button>
          </Alert>
        </div>
      )}

      {ready && !on && !setup && !codes && (
        <div className="mt">
          {startErr && <div style={{ marginBottom: 10 }}><Alert kind="err">{startErr}</Alert></div>}
          <button type="button" className="primary" disabled={busy} onClick={start}>{busy ? <><Spinner />Starting…</> : 'Set up two-step verification'}</button>
        </div>
      )}

      {ready && setup && (
        <form className="mt" onSubmit={enable} noValidate aria-label="Set up two-step verification">
          <ol role="list" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 12 }}>
            <li className="card soft">
              <h3>Step 1: add the key to your authenticator app</h3>
              <p className="muted" style={{ marginBottom: 6 }}>In the app choose <em>Add account</em> (or <em>Enter a setup key</em>) and type this key. Pick the time-based option if it asks.</p>
              <code style={{ display: 'block', fontSize: 17, margin: '6px 0', userSelect: 'all', wordBreak: 'break-all' }} aria-label="Setup key">{grouped}</code>
              <div className="row">
                <button type="button" className="sm" onClick={() => copy(setup.secret, 'key')}><Copy size={14} aria-hidden />Copy key</button>
                {setup.otpauthUri.startsWith('otpauth://') && <a className="btn sm" href={setup.otpauthUri}><ExternalLink size={14} aria-hidden />Open in authenticator app</a>}
              </div>
              <div className="field-hint">On a phone with an authenticator app installed, “Open in authenticator app” adds the account for you.</div>
            </li>
            <li className="card soft">
              <h3>Step 2: enter the 6-digit code</h3>
              <label htmlFor="mfa-code" style={{ marginTop: 4 }}>Code shown in the app</label>
              <input id="mfa-code" required inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} style={{ maxWidth: 180 }}
                onChange={(e) => { setCode(e.target.value); setCodeErr(null); }} aria-invalid={!!codeErr} aria-describedby={codeErr ? 'mfa-code-err mfa-code-hint' : 'mfa-code-hint'} />
              {codeErr && <div id="mfa-code-err" className="field-err" role="alert">{codeErr}</div>}
              <div id="mfa-code-hint" className="field-hint">The code changes every 30 seconds. If it is refused, check that your phone’s clock is set automatically.</div>
            </li>
          </ol>
          <div className="form-actions"><button type="button" onClick={cancelSetup} disabled={busy}>Cancel</button><button type="submit" className="primary" disabled={busy}>{busy ? <><Spinner />Checking…</> : 'Turn on'}</button></div>
        </form>
      )}

      {ready && on && !codes && !disable.open && (
        <div className="mt">
          <div className="row spread">
            <span className={left <= 3 ? 'warnc' : 'muted'}>{left} recovery code{left === 1 ? '' : 's'} left</span>
            <button type="button" className="danger" disabled={busy || status.refreshing} onClick={() => setDisable((d) => ({ ...d, open: true }))}>Turn off</button>
          </div>
          {left <= 3 && <div className="field-hint">Running low? Turn two-step verification off and on again to get a fresh set of codes.</div>}
        </div>
      )}
      {ready && on && !codes && disable.open && (
        <form className="mt" onSubmit={turnOff} noValidate aria-label="Turn off two-step verification">
          <p className="muted" style={{ marginBottom: 0 }}>To turn it off we need your password and a current code, so nobody else can do this from a device you left signed in.</p>
          <PasswordField id="mfa-off-pw" label="Password" value={disable.password} onChange={(v) => { setDisable((d) => ({ ...d, password: v })); setDErr((x) => ({ ...x, password: undefined, form: undefined })); }} autoComplete="current-password" error={dErr.password} />
          <label htmlFor="mfa-off-code">{disable.recovery ? 'Recovery code' : 'Authenticator code'}</label>
          <input id="mfa-off-code" value={disable.code} autoComplete="one-time-code" inputMode={disable.recovery ? 'text' : 'numeric'} style={{ maxWidth: 240 }}
            onChange={(e) => { setDisable((d) => ({ ...d, code: e.target.value })); setDErr((x) => ({ ...x, code: undefined, form: undefined })); }} aria-invalid={!!dErr.code} aria-describedby={dErr.code ? 'mfa-off-code-err' : undefined} />
          {dErr.code && <div id="mfa-off-code-err" className="field-err" role="alert">{dErr.code}</div>}
          <div className="mt-sm"><button type="button" className="ghost sm" onClick={() => { setDisable((d) => ({ ...d, recovery: !d.recovery, code: '' })); setDErr((x) => ({ ...x, code: undefined })); }}>{disable.recovery ? 'Use an authenticator code instead' : 'Use a recovery code instead'}</button></div>
          {dErr.form && <div className="mt"><Alert kind="err">{dErr.form}</Alert></div>}
          <div className="form-actions">
            <button type="button" onClick={() => { setDisable({ open: false, password: '', code: '', recovery: false }); setDErr({}); }} disabled={busy}>Cancel</button>
            <button type="submit" className="danger solid" disabled={busy}>{busy ? <><Spinner />Turning off…</> : 'Turn off two-step verification'}</button>
          </div>
        </form>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------------------------------------ signed-in devices */

function SessionsCard() {
  const router = useRouter();
  const ui = useUi();
  const { logout } = useAuth();
  const sessions = useLoad(() => api<SessionRow[]>('/auth/sessions'));
  const [busyId, setBusyId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const rows = sessions.data?.data.slice().sort((a, b) => Number(b.current) - Number(a.current));

  async function revoke(s: SessionRow) {
    const name = device(s.userAgent).label;
    const yes = await ui.confirm({ title: `Sign out ${name}?`, body: 'That device will be signed out and will need your password to get back in.', confirmLabel: 'Sign out device', danger: true });
    if (!yes) return;
    setBusyId(s.id);
    try { await api(`/auth/sessions/${s.id}`, { method: 'DELETE' }); ui.ok(`Signed out ${name}.`); sessions.reload(); }
    catch (e) { ui.err(errorText(e)); }
    setBusyId(null);
  }
  async function everywhere() {
    const yes = await ui.confirm({ title: 'Sign out everywhere?', body: 'Every device, including this one, will be signed out. You will need to sign in again.', confirmLabel: 'Sign out everywhere', danger: true });
    if (!yes) return;
    setLeaving(true);
    try {
      await api('/auth/logout-all', { method: 'POST', body: {} });
      ui.ok('Signed out of every device.');
      await logout(); router.replace('/login');
    } catch (e) { ui.err(errorText(e)); setLeaving(false); }
  }

  return (
    <section className="card" aria-labelledby="dev-h" aria-busy={sessions.refreshing}>
      <div className="row spread">
        <h2 id="dev-h" style={{ margin: 0 }}>Signed-in devices</h2>
        <button type="button" className="danger" onClick={everywhere} disabled={leaving}>{leaving ? <Spinner /> : <LogOut size={16} aria-hidden />}Sign out everywhere</button>
      </div>
      <div className="muted mt-sm">Places where your account is signed in. If you do not recognize one, sign it out and change your password.</div>
      {sessions.error && (
        <div className="mt"><Alert kind="err">{rows ? 'The list could not be refreshed. ' : 'The list of devices could not be loaded. '}{sessions.error}
          <button type="button" className="sm" style={{ marginLeft: 8 }} onClick={sessions.reload}>Retry</button></Alert></div>
      )}
      {(rows || sessions.loading) && (
        <div className="tablewrap mt" style={{ border: '1px solid var(--line)', borderRadius: 'var(--radius-sm)' }}>
          <table className="rtable">
            <caption className="sr-only">Devices signed in to your account</caption>
            <thead><tr><th scope="col">Device</th><th scope="col">Network address</th><th scope="col">Signed in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {!rows && <TableSkeleton cols={4} rows={3} />}
              {rows?.map((s) => {
                const d = device(s.userAgent);
                const Icon = d.mobile ? Smartphone : Monitor;
                return (
                  <tr key={s.id} style={s.current ? { background: 'var(--brand-soft)' } : undefined}>
                    <td className="cell-title" title={s.userAgent ?? undefined}>
                      <span className="row" style={{ gap: 8 }}><Icon size={16} aria-hidden style={{ color: 'var(--muted)' }} />{d.label}{s.current && <span className="badge brand">This device</span>}</span>
                    </td>
                    <td data-label="Network address" className="num">{s.ip ?? '—'}</td>
                    <td data-label="Signed in"><time dateTime={s.createdAt} title={fmtDateTime(s.createdAt)}>{fmtDateTime(s.createdAt)}</time> <span className="muted">({timeAgo(s.createdAt)})</span></td>
                    <td data-label="Actions">
                      {s.current ? <span className="muted">You are using this one</span> : (
                        <div className="tbl-actions">
                          <button type="button" className="sm danger" aria-label={`Sign out ${d.label}, signed in ${fmtDateTime(s.createdAt)}`} disabled={busyId === s.id || leaving} onClick={() => revoke(s)}>
                            {busyId === s.id ? <Spinner size={14} /> : <LogOut size={14} aria-hidden />}Sign out
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
              {rows?.length === 0 && <tr><td colSpan={4} className="muted">No active sessions.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
