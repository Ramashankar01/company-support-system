'use client';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { FileText, Paperclip, X } from 'lucide-react';
import { api, uploadFile } from '@/lib/api';
import { fieldsFor, useTicketConfig, type Category, type DeptRef, type Field, type Ticket } from '@/lib/tickets';
import { attachmentProblem, ATTACHMENT_EXTENSIONS, fmtSize } from '@/lib/format';
import { useAuth } from '@/components/auth';
import { Alert, EmptyState, LinkButton, PageHead, PageLoading, Spinner, errorText, useLoad, useUi } from '@/components/ui';

type Values = Record<string, unknown>;
const MAX_FILES = 10;

/** Renders one configured field. The set of fields comes from the tenant's configuration, not from code. */
function FieldInput({ f, value, onChange, users, departments }: { f: Field; value: unknown; onChange(v: unknown): void; users: { id: string; name: string }[]; departments: DeptRef[] }) {
  const id = `f_${f.key}`;
  const req = f.required;
  const star = req ? <span className="err" aria-hidden> *</span> : null;
  const label: ReactNode = <label htmlFor={id}>{f.label}{star}</label>;
  switch (f.type) {
    case 'textarea': return <>{label}<textarea id={id} rows={3} required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} /></>;
    case 'number': return <>{label}<input id={id} type="number" required={req} value={(value as number | string) ?? ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} /></>;
    case 'date': return <>{label}<input id={id} type="date" required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)} /></>;
    // kept exactly as the browser gives it ("2026-10-04T10:30"); converted to a timestamp when the form is sent
    case 'datetime': return <>{label}<input id={id} type="datetime-local" required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)} /></>;
    case 'checkbox': return <label className="perm" style={{ marginTop: 12 }}><input type="checkbox" required={req} checked={!!value} onChange={(e) => onChange(e.target.checked)} />{f.label}{star}</label>;
    case 'dropdown': return <>{label}<select id={id} required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">Select…</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select></>;
    case 'radio': return <fieldset><legend>{f.label}{star}</legend>{f.options.map((o, i) => <label key={o} className="perm"><input type="radio" name={id} required={req && i === 0} checked={value === o} onChange={() => onChange(o)} />{o}</label>)}</fieldset>;
    case 'multiselect': {
      const cur = (value as string[]) ?? [];
      return <fieldset><legend>{f.label}{star}</legend>{f.options.map((o) => <label key={o} className="perm"><input type="checkbox" checked={cur.includes(o)} onChange={(e) => onChange(e.target.checked ? [...cur, o] : cur.filter((x) => x !== o))} />{o}</label>)}</fieldset>;
    }
    case 'user': return <>{label}<select id={id} required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">Select…</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></>;
    case 'department': return <>{label}<select id={id} required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value || undefined)}><option value="">Select…</option>{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></>;
    default: return <>{label}<input id={id} required={req} value={(value as string) ?? ''} onChange={(e) => onChange(e.target.value)} maxLength={500} /></>;
  }
}

/** Categories as an indented list of any depth (the settings screen allows any depth), safe against accidental cycles. */
function categoryOptions(all: Category[]): { id: string; label: string; depth: number }[] {
  const out: { id: string; label: string; depth: number }[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number, path: string[]) => {
    for (const c of all.filter((x) => x.parentId === parent).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push({ id: c.id, depth, label: [...path, c.name].join(' › ') });
      walk(c.id, depth + 1, [...path, c.name]);
    }
  };
  walk(null, 0, []);
  return out;
}

export function NewTicket({ base }: { base: '/customer' | '/agent' }) {
  const { can } = useAuth();
  const ui = useUi();
  const router = useRouter();
  const cfgLoad = useTicketConfig();
  const staff = can('tickets.view_all');
  const users = useLoad(() => (can('users.view') ? api<{ id: string; name: string; status: string }[]>('/admin/users?limit=200') : Promise.resolve({ data: [] as { id: string; name: string; status: string }[] })));
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [priorityId, setPriorityId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [requesterId, setRequesterId] = useState('');
  const [values, setValues] = useState<Values>({});
  const [files, setFiles] = useState<File[]>([]);
  const [fileKey, setFileKey] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cfg = cfgLoad.data?.data;
  const category = cfg?.categories.find((c) => c.id === categoryId);
  const effectiveDept = category?.departmentId ?? (departmentId || null);
  const fields = useMemo(() => (cfg ? fieldsFor(cfg, categoryId || null, effectiveDept) : []), [cfg, categoryId, effectiveDept]);
  const catOptions = useMemo(() => (cfg ? categoryOptions(cfg.categories) : []), [cfg]);

  function pick(list: FileList | null) {
    const next = [...files];
    for (const f of [...(list ?? [])]) {
      const problem = attachmentProblem(f);
      if (problem) ui.err(problem);
      else if (next.length >= MAX_FILES) { ui.err(`You can attach up to ${MAX_FILES} files.`); break; }
      else if (!next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    setFiles(next); setFileKey((k) => k + 1);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    // checkbox groups cannot use the browser's own "required", so check them here
    const missing = fields.find((f) => f.required && f.type === 'multiselect' && !((values[f.key] as string[] | undefined)?.length));
    if (missing) { setError(`Choose at least one option for “${missing.label}”.`); return; }
    setBusy(true); setError(null);
    // only send values for fields currently shown (switching category hides some)
    const fieldValues = Object.fromEntries(fields.filter((f) => values[f.key] !== undefined).map((f) => [f.key, f.type === 'datetime' ? new Date(values[f.key] as string).toISOString() : values[f.key]]));
    try {
      const r = await api<Ticket>('/tickets', { method: 'POST', body: { subject: subject.trim(), description, priorityId: priorityId || undefined, categoryId: categoryId || null, departmentId: effectiveDept, fieldValues, ...(requesterId ? { requesterId } : {}) } });
      const failed: string[] = [];
      for (const f of files) { try { await uploadFile(`/tickets/${r.data.id}/attachments`, f); } catch { failed.push(f.name); } }
      if (failed.length) ui.err(`Ticket created, but these files could not be attached: ${failed.join(', ')}. You can add them from the ticket.`); else ui.ok(`Ticket #${r.data.number} created`);
      router.replace(`${base}/tickets/${r.data.id}`);
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  if (cfgLoad.loading && !cfg) return <PageLoading rows={5} />;
  if (!cfg) return <div className="form-col"><div className="card"><EmptyState title="We couldn’t load the ticket form" action={<div className="row"><button onClick={cfgLoad.reload}>Try again</button><LinkButton href={base} variant="primary">Back to tickets</LinkButton></div>}>{cfgLoad.error}</EmptyState></div></div>;

  const requesters = (users.data?.data ?? []).filter((u) => u.status === 'active');
  return (
    <>
      <PageHead title={staff ? 'Create a ticket' : 'Create a ticket'} sub={staff ? 'Log a ticket for yourself or on behalf of a customer.' : 'Tell us what you need help with and we will get back to you.'} back={{ href: base, label: staff ? 'Ticket queue' : 'My tickets' }} />
      <form className="card form-col" onSubmit={submit} aria-label="New ticket">
        {staff && requesters.length > 0 && (<>
          <label htmlFor="req" style={{ marginTop: 0 }}>On behalf of <span className="opt muted">(optional, defaults to you)</span></label>
          <select id="req" value={requesterId} onChange={(e) => setRequesterId(e.target.value)}>
            <option value="">Myself</option>{requesters.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </>)}
        <label htmlFor="subj" style={staff && requesters.length > 0 ? undefined : { marginTop: 0 }}>Subject<span className="err" aria-hidden> *</span></label>
        <input id="subj" required minLength={3} maxLength={200} value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="A short summary of the problem" autoFocus />
        <label htmlFor="desc">What happened?<span className="err" aria-hidden> *</span></label>
        <textarea id="desc" required rows={6} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Include what you expected, what you saw, and anything you already tried." />

        <div className="form-grid">
          {cfg.departments.length > 0 && <div>
            <label htmlFor="dept">Department</label>
            <select id="dept" value={category?.departmentId ?? departmentId} disabled={!!category?.departmentId} onChange={(e) => setDepartmentId(e.target.value)} aria-describedby={category?.departmentId ? 'dept-hint' : undefined}>
              <option value="">Not sure</option>{cfg.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            {category?.departmentId && <div id="dept-hint" className="field-hint">Set by the category you chose.</div>}
          </div>}
          {catOptions.length > 0 && <div>
            <label htmlFor="cat">Category</label>
            <select id="cat" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">Not sure</option>{catOptions.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>}
          <div>
            <label htmlFor="prio">Priority</label>
            <select id="prio" value={priorityId} onChange={(e) => setPriorityId(e.target.value)}>
              <option value="">{cfg.priorities.find((p) => p.isDefault)?.name ?? 'Default'} (default)</option>
              {cfg.priorities.filter((p) => !p.isDefault).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
        </div>

        {fields.length > 0 && <div className="form-grid">{fields.map((f) => <div key={f.id}><FieldInput f={f} value={values[f.key]} onChange={(v) => setValues((s) => ({ ...s, [f.key]: v }))} users={requesters} departments={cfg.departments} /></div>)}</div>}

        <label htmlFor="files-btn">Attachments <span className="opt muted">(optional)</span></label>
        <div className="row">
          <label className="btn" id="files-btn" style={{ margin: 0, cursor: 'pointer' }}><Paperclip size={16} aria-hidden />Choose files<input key={fileKey} type="file" multiple className="sr-only" onChange={(e) => pick(e.target.files)} aria-describedby="files-hint" /></label>
          <span id="files-hint" className="field-hint" style={{ margin: 0 }}>Up to {MAX_FILES} files, {fmtSize(10 * 1024 * 1024)} each. {ATTACHMENT_EXTENSIONS.slice(0, 6).join(', ')} and Office documents.</span>
        </div>
        {files.length > 0 && <ul className="files" style={{ listStyle: 'none', padding: 0 }}>{files.map((f) => <li key={f.name + f.size} className="badge"><FileText size={12} aria-hidden />{f.name} <span className="muted">{fmtSize(f.size)}</span><button type="button" className="ghost icon" style={{ minHeight: 20, width: 20, boxShadow: 'none' }} aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}><X size={12} aria-hidden /></button></li>)}</ul>}

        {error && <div className="mt"><Alert>{error}</Alert></div>}
        <div className="form-actions"><button type="button" onClick={() => router.back()}>Cancel</button><button className="primary" disabled={busy}>{busy ? <><Spinner />Submitting…</> : 'Submit ticket'}</button></div>
      </form>
    </>
  );
}
