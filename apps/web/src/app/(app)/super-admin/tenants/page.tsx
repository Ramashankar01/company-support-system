'use client';
import { useEffect, useState, type FormEvent } from 'react';
import { Building2, CheckCircle2, Copy, Plus } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LoadError, Modal, PageHead, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';
import { fmtDate } from '@/lib/format';

interface Tenant { id: string; slug: string; name: string; status: string; createdAt: string }
type TenantStatus = 'active' | 'suspended' | 'archived';

const PAGE = 50;
const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;
const PASSWORD_RULE = 'At least 10 characters, with an upper-case letter, a lower-case letter and a digit.';
const STATUS_TONE: Record<string, string> = { active: 'ok', suspended: 'warn', disabled: 'warn', archived: '' };
const label = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'The password needs at least 10 characters.';
  if (!/[a-z]/.test(pw) || !/[A-Z]/.test(pw) || !/\d/.test(pw)) return 'The password needs an upper-case letter, a lower-case letter and a digit.';
  return null;
}

/** What each status change does, in words. Used for the confirmation and the toast. */
const CHANGES: Record<TenantStatus, { title: (n: string) => string; body: (n: string) => string; confirm: string; danger: boolean; done: (n: string) => string }> = {
  suspended: {
    title: (n) => `Suspend “${n}”?`,
    body: (n) => `Everyone in ${n} is locked out straight away: their users can no longer sign in and their open sessions stop working. Nothing is deleted, and you can activate the organisation again at any time.`,
    confirm: 'Suspend tenant', danger: true, done: (n) => `“${n}” was suspended.`,
  },
  archived: {
    title: (n) => `Archive “${n}”?`,
    body: (n) => `${n} is closed: all of its users lose access immediately. Its data is kept, but archived organisations cannot be reactivated from this page.`,
    confirm: 'Archive tenant', danger: true, done: (n) => `“${n}” was archived.`,
  },
  active: {
    title: (n) => `Activate “${n}”?`,
    body: (n) => `The users of ${n} will be able to sign in again.`,
    confirm: 'Activate tenant', danger: false, done: (n) => `“${n}” was activated.`,
  },
};

export default function TenantsPage() {
  const { can } = useAuth();
  const ui = useUi();
  const [page, setPage] = useState(0);
  const tenants = useLoad(() => api<Tenant[]>(`/platform/tenants?limit=${PAGE}&offset=${page * PAGE}`), [page]);
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const manage = can('tenants.manage');
  const rows = tenants.data?.data ?? [];
  const total = tenants.data?.meta?.total ?? rows.length;
  const from = total === 0 ? 0 : page * PAGE + 1;
  const to = Math.min(total, page * PAGE + rows.length);

  useEffect(() => {
    if (tenants.data && rows.length === 0 && total > 0 && page > 0) setPage(Math.ceil(total / PAGE) - 1);
  }, [tenants.data, rows.length, total, page]);

  async function setStatus(t: Tenant, status: TenantStatus) {
    if (busyId) return;
    const c = CHANGES[status];
    const yes = await ui.confirm({ title: c.title(t.name), body: c.body(t.name), confirmLabel: c.confirm, danger: c.danger });
    if (!yes) return;
    setBusyId(t.id);
    try {
      await api(`/platform/tenants/${t.id}`, { method: 'PATCH', body: { status } });
      ui.ok(c.done(t.name));
      tenants.reload();
    } catch (e) { ui.err(errorText(e)); } finally { setBusyId(null); }
  }

  return (
    <>
      <PageHead title="Tenants" sub={tenants.data ? `${total} ${total === 1 ? 'organization' : 'organizations'}` : undefined}
        action={manage ? <button className="primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden />New tenant</button> : undefined} />
      {tenants.error && tenants.data && (
        <div style={{ marginBottom: 12 }}><Alert>{tenants.error} <button className="sm" style={{ marginLeft: 8 }} disabled={tenants.refreshing} onClick={() => tenants.reload()}>Retry</button></Alert></div>
      )}
      {tenants.error && !tenants.data ? <LoadError message={tenants.error} onRetry={() => tenants.reload()} /> : (
        <>
          <div className="card tablewrap" aria-busy={tenants.loading}>
            <table className="rtable">
              <caption className="sr-only">Organizations on the platform</caption>
              <thead><tr><th scope="col">Name</th><th scope="col">Sign-in short name</th><th scope="col">Status</th><th scope="col">Created</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {tenants.loading && <TableSkeleton cols={5} />}
                {rows.map((t) => {
                  const canSuspend = manage && t.status === 'active';
                  const canActivate = manage && (t.status === 'suspended' || t.status === 'disabled');
                  const canArchive = manage && t.status !== 'archived';
                  const running = busyId === t.id;
                  return (
                    <tr key={t.id}>
                      <td className="cell-title">{t.name}</td>
                      <td data-label="Short name"><code>{t.slug}</code></td>
                      <td data-label="Status"><span className={`badge ${STATUS_TONE[t.status] ?? ''}`}>{label(t.status)}</span></td>
                      <td data-label="Created">{fmtDate(t.createdAt)}</td>
                      {canSuspend || canActivate || canArchive ? (
                        <td data-label="Actions">
                          <div className="tbl-actions">
                            {canSuspend && <button className="sm" aria-label={`Suspend ${t.name}`} disabled={!!busyId} onClick={() => setStatus(t, 'suspended')}>{running && <Spinner size={14} />}Suspend</button>}
                            {canActivate && <button className="sm" aria-label={`Activate ${t.name}`} disabled={!!busyId} onClick={() => setStatus(t, 'active')}>{running && <Spinner size={14} />}Activate</button>}
                            {canArchive && <button className="sm danger" aria-label={`Archive ${t.name}`} disabled={!!busyId} onClick={() => setStatus(t, 'archived')}>{running && <Spinner size={14} />}Archive</button>}
                          </div>
                        </td>
                      ) : <td className="cell-hide-mobile" />}
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!tenants.loading && !tenants.error && rows.length === 0 && (
              <EmptyState icon={<Building2 size={22} />} title="No tenants yet"
                action={manage ? <button className="primary" onClick={() => setOpen(true)}><Plus size={16} aria-hidden />Create the first tenant</button> : undefined}>
                Each tenant is a separate organization with its own people, roles and tickets.
              </EmptyState>
            )}
          </div>
          {total > 0 && (
            <div className="row spread mt">
              <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
              {total > PAGE && (
                <div className="row">
                  <button disabled={page === 0 || tenants.loading} onClick={() => setPage(page - 1)}>Previous</button>
                  <button disabled={(page + 1) * PAGE >= total || tenants.loading} onClick={() => setPage(page + 1)}>Next</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
      {open && <NewTenant onClose={() => setOpen(false)} onCreated={() => tenants.reload()} />}
    </>
  );
}

function NewTenant({ onClose, onCreated }: { onClose(): void; onCreated(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: '', slug: '', adminName: '', adminEmail: '', adminPassword: '' });
  const [error, setError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [pwError, setPwError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ name: string; slug: string; adminEmail: string } | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => { setF({ ...f, [k]: k === 'slug' ? e.target.value.toLowerCase() : e.target.value }); if (k === 'slug') setSlugError(null); if (k === 'adminPassword') setPwError(null); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    const slug = f.slug.trim().toLowerCase();
    const badSlug = SLUG_RE.test(slug) ? null : 'Use 3–40 lowercase letters, digits or hyphens, starting and ending with a letter or digit.';
    const badPw = passwordProblem(f.adminPassword);
    setSlugError(badSlug); setPwError(badPw);
    if (badSlug || badPw) return;
    setBusy(true); setError(null);
    try {
      const r = await api<{ tenant: Tenant }>('/platform/tenants', { method: 'POST', body: { name: f.name.trim(), slug, admin: { name: f.adminName.trim(), email: f.adminEmail.trim(), password: f.adminPassword } } });
      const made = { name: r.data.tenant?.name ?? f.name.trim(), slug: r.data.tenant?.slug ?? slug, adminEmail: f.adminEmail.trim() };
      ui.ok(`Tenant “${made.name}” was created.`);
      onCreated();
      setCreated(made);
    } catch (err) { setError(errorText(err)); }
    setBusy(false);
  }

  if (created) return <Created info={created} onClose={onClose} />;

  return (
    <Modal title="New tenant" onClose={onClose}>
      <form onSubmit={submit}>
        {error && <div style={{ marginBottom: 8 }}><Alert>{error}</Alert></div>}
        <label htmlFor="nt-name">Company name</label>
        <input id="nt-name" required maxLength={120} value={f.name} onChange={set('name')} autoComplete="off" />
        <label htmlFor="nt-slug">Sign-in short name</label>
        <input id="nt-slug" required value={f.slug} onChange={set('slug')} placeholder="abc-retail" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off"
          aria-invalid={!!slugError} aria-describedby={slugError ? 'nt-slug-hint nt-slug-err' : 'nt-slug-hint'} />
        <div id="nt-slug-hint" className="field-hint">3–40 lowercase letters, digits and hyphens. People type this on the sign-in page to choose their organisation, and it cannot be changed later.</div>
        {slugError && <div id="nt-slug-err" className="field-err" role="alert">{slugError}</div>}
        <label htmlFor="nt-an">First administrator name</label>
        <input id="nt-an" required maxLength={120} value={f.adminName} onChange={set('adminName')} autoComplete="off" />
        <label htmlFor="nt-ae">Administrator email</label>
        <input id="nt-ae" type="email" required maxLength={254} value={f.adminEmail} onChange={set('adminEmail')} autoComplete="off" />
        <label htmlFor="nt-ap">Temporary password</label>
        <input id="nt-ap" type="password" required minLength={10} value={f.adminPassword} onChange={set('adminPassword')} autoComplete="new-password"
          aria-invalid={!!pwError} aria-describedby={pwError ? 'nt-ap-hint nt-ap-err' : 'nt-ap-hint'} />
        <div id="nt-ap-hint" className="field-hint">{PASSWORD_RULE}</div>
        {pwError && <div id="nt-ap-err" className="field-err" role="alert">{pwError}</div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button className="primary" disabled={busy}>{busy && <Spinner />}Create tenant</button>
        </div>
      </form>
    </Modal>
  );
}

/** Shown right after creation: the short name is what the new administrator must type to sign in, so it gets the stage. */
function Created({ info, onClose }: { info: { name: string; slug: string; adminEmail: string }; onClose(): void }) {
  const ui = useUi();
  async function copy() {
    try { await navigator.clipboard.writeText(info.slug); ui.ok('Short name copied.'); } catch { ui.err('Could not copy. Select the short name and copy it by hand.'); }
  }
  return (
    <Modal title="Tenant created" onClose={onClose}>
      <p><CheckCircle2 size={16} className="okc" aria-hidden style={{ verticalAlign: '-3px' }} /> <strong>{info.name}</strong> is ready.</p>
      <p className="muted" style={{ marginBottom: 4 }}>Sign-in organisation short name</p>
      <div className="card soft row spread" style={{ padding: '12px 16px' }}>
        <code style={{ fontSize: 22, fontWeight: 650, overflowWrap: 'anywhere' }}>{info.slug}</code>
        <button type="button" className="sm" onClick={copy}><Copy size={14} aria-hidden />Copy<span className="sr-only"> short name</span></button>
      </div>
      <p className="field-hint">
        {info.adminEmail} signs in with this short name, their email and the temporary password you just set. Pass the temporary password on through a secure channel; it is not shown again.
      </p>
      <div className="form-actions"><button className="primary" data-autofocus onClick={onClose}>Done</button></div>
    </Modal>
  );
}
