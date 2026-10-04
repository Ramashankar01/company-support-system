'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Bell, FileText, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { Alert, EmptyState, LoadError, Modal, PageHead, PageLoading, Spinner, TableSkeleton, errorText, useLoad, useUi } from '@/components/ui';

interface Cfg {
  events: Record<string, string>; audiences: string[]; conditions: string[]; variables: string[];
  channels: Record<string, { label: string; available: boolean; reason: string | null }>;
  defaults: Record<string, { title: string; body: string }>;
}
interface Tpl { id: string; name: string; event: string; title: string; body: string; active: boolean }
interface Rule { id: string; event: string; audience: string; audienceId: string | null; condition: string; channel: string; templateId: string | null; active: boolean }
interface Role { id: string; name: string }

/** "department_manager" -> "Department manager": the fallback for any code this page has no wording for yet. */
const prettify = (code: string) => { const s = code.replace(/[._-]+/g, ' ').trim(); return s ? s[0]!.toUpperCase() + s.slice(1) : code; };

const AUDIENCE_LABEL: Record<string, string> = { requester: 'The customer who raised it', assignee: 'The assigned agent', department_manager: 'The department manager', role: 'Everyone with a role' };
const CONDITION_LABEL: Record<string, string> = { any: 'Always', requester_message: 'Only when the customer wrote', staff_message: 'Only when staff wrote' };
const audienceLabel = (code: string) => AUDIENCE_LABEL[code] ?? prettify(code);
const conditionLabel = (code: string) => CONDITION_LABEL[code] ?? prettify(code);
const eventLabel = (cfg: Cfg, code: string) => cfg.events[code] ?? prettify(code);

export default function NotificationSettings() {
  const ui = useUi();
  const cfgL = useLoad(() => api<Cfg>('/admin/notifications/config'));
  const rules = useLoad(() => api<Rule[]>('/admin/notification-rules'));
  const tpls = useLoad(() => api<Tpl[]>('/admin/notification-templates'));
  const roles = useLoad(() => api<Role[]>('/admin/roles'));
  const [ruleEdit, setRuleEdit] = useState<Rule | 'new' | null>(null);
  const [tplEdit, setTplEdit] = useState<Tpl | 'new' | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const cfg = cfgL.data?.data;

  if (!cfg) {
    if (cfgL.loading) return <PageLoading rows={4} />;
    return (
      <>
        <PageHead title="Notifications" sub="Decide who is told about what, and the wording they see." />
        <LoadError message={cfgL.error ?? 'The notification settings could not be loaded.'} onRetry={cfgL.reload} />
      </>
    );
  }

  const ruleRows = rules.data?.data;
  const tplRows = tpls.data?.data;
  const roleRows = roles.data?.data ?? [];
  const tplName = (id: string | null) => (id ? tplRows?.find((t) => t.id === id)?.name ?? 'Unknown template' : 'Built-in wording');
  const roleName = (id: string | null) => roleRows.find((r) => r.id === id)?.name;
  const notifyLabel = (r: Rule) => (r.audience === 'role' ? (roleName(r.audienceId) ? `Everyone with the role “${roleName(r.audienceId)}”` : 'Everyone with a certain role') : audienceLabel(r.audience));
  const ruleLabel = (r: Rule) => `${eventLabel(cfg, r.event)}, notify ${notifyLabel(r)}`;

  async function removeRule(r: Rule) {
    const yes = await ui.confirm({ title: 'Delete this rule?', body: `“${ruleLabel(r)}” will stop notifying anyone. Notifications already sent are kept.`, confirmLabel: 'Delete rule', danger: true });
    if (!yes) return;
    setBusyId(r.id);
    try { await api(`/admin/notification-rules/${r.id}`, { method: 'DELETE' }); ui.ok('Rule deleted.'); rules.reload(); } catch (e) { ui.err(errorText(e)); }
    setBusyId(null);
  }
  async function removeTemplate(t: Tpl) {
    const using = ruleRows?.filter((r) => r.templateId === t.id).length ?? 0;
    if (using > 0) { ui.err(`${using} rule${using === 1 ? ' uses' : 's use'} “${t.name}”. Change or delete ${using === 1 ? 'it' : 'them'} first.`); return; }
    const yes = await ui.confirm({ title: `Delete “${t.name}”?`, body: 'The template is removed for good. Rules that need wording can use the built-in text instead.', confirmLabel: 'Delete template', danger: true });
    if (!yes) return;
    setBusyId(t.id);
    try { await api(`/admin/notification-templates/${t.id}`, { method: 'DELETE' }); ui.ok('Template deleted.'); tpls.reload(); } catch (e) { ui.err(errorText(e)); }
    setBusyId(null);
  }
  async function toggle(r: Rule) {
    setBusyId(r.id);
    try { await api(`/admin/notification-rules/${r.id}`, { method: 'PATCH', body: { active: !r.active } }); ui.ok(r.active ? 'Rule turned off.' : 'Rule turned on.'); rules.reload(); } catch (e) { ui.err(errorText(e)); }
    setBusyId(null);
  }

  const channels = Object.entries(cfg.channels);

  return (
    <>
      <PageHead title="Notifications" sub="Decide who is told about what, and the wording they see." />

      <div className="stack">
        <section className="card" aria-labelledby="nt-channels-h">
          <h2 id="nt-channels-h">Channels</h2>
          <ul className="row" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {channels.map(([id, c]) => (
              <li key={id}>
                <span className={`badge ${c.available ? 'ok' : ''}`} title={c.reason ?? 'Delivering'}>
                  <span className="dot" style={{ background: c.available ? 'var(--ok)' : 'var(--muted)' }} aria-hidden />
                  {c.label}{!c.available && <span className="muted">· not set up</span>}
                  {!c.available && c.reason && <span className="sr-only">: {c.reason}</span>}
                </span>
              </li>
            ))}
          </ul>
          <p className="field-hint" style={{ marginBottom: 0 }}>Outbound webhooks for your own systems are managed separately under Integrations. Email, SMS, WhatsApp and push need a provider before rules can use them.</p>
        </section>

        <section aria-labelledby="nt-rules-h" aria-busy={rules.refreshing}>
          <div className="row spread" style={{ marginBottom: 10, alignItems: 'flex-end' }}>
            <div><h2 id="nt-rules-h" style={{ margin: 0 }}>Rules</h2><div className="muted">When something happens, tell these people. Each person is notified at most once per event.</div></div>
            <button className="primary" onClick={() => setRuleEdit('new')}><Plus size={16} aria-hidden />Add rule</button>
          </div>
          {rules.error && <div style={{ marginBottom: 10 }}><RetryAlert message={ruleRows ? 'The rules could not be refreshed.' : 'The rules could not be loaded.'} detail={rules.error} onRetry={rules.reload} /></div>}
          {roles.error && ruleRows?.some((r) => r.audience === 'role') && <div style={{ marginBottom: 10 }}><Alert kind="warn">Role names could not be loaded ({roles.error}), so rules for a role show a general label.</Alert></div>}
          {(ruleRows || rules.loading) && (
            <div className="card tablewrap">
              <table className="rtable">
                <caption className="sr-only">Notification rules</caption>
                <thead><tr><th scope="col">When</th><th scope="col">Notify</th><th scope="col">Condition</th><th scope="col">Wording</th><th scope="col">Status</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {!ruleRows && <TableSkeleton cols={6} rows={3} />}
                  {ruleRows?.map((r) => (
                    <tr key={r.id}>
                      <td className="cell-title">{eventLabel(cfg, r.event)}</td>
                      <td data-label="Notify">{notifyLabel(r)}</td>
                      <td data-label="Condition">{r.event === 'ticket.message' ? conditionLabel(r.condition) : <span className="muted">Always</span>}</td>
                      <td data-label="Wording">{tplName(r.templateId)}</td>
                      <td data-label="Status">
                        <label className="perm">
                          <input type="checkbox" aria-label={`Rule active: ${ruleLabel(r)}`} checked={r.active} disabled={busyId === r.id} onChange={() => toggle(r)} />
                          <span className={r.active ? '' : 'muted'}>{r.active ? 'On' : 'Off'}</span>
                        </label>
                      </td>
                      <td data-label="Actions">
                        <div className="tbl-actions">
                          <button className="sm" aria-label={`Edit rule: ${ruleLabel(r)}`} disabled={busyId === r.id} onClick={() => setRuleEdit(r)}><Pencil size={14} aria-hidden />Edit</button>
                          <button className="sm danger" aria-label={`Delete rule: ${ruleLabel(r)}`} disabled={busyId === r.id} onClick={() => removeRule(r)}>{busyId === r.id ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}Delete</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {ruleRows?.length === 0 && (
                <EmptyState icon={<Bell size={22} />} title="No rules yet" action={<button className="primary" onClick={() => setRuleEdit('new')}><Plus size={16} aria-hidden />Add a rule</button>}>
                  Nobody is notified about anything until you add a rule.
                </EmptyState>
              )}
            </div>
          )}
        </section>

        <section aria-labelledby="nt-tpl-h" aria-busy={tpls.refreshing}>
          <div className="row spread" style={{ marginBottom: 10, alignItems: 'flex-end' }}>
            <div><h2 id="nt-tpl-h" style={{ margin: 0 }}>Message templates</h2><div className="muted">Use variables like {'{{ticket.id}}'} in titles and messages.</div></div>
            <button className="primary" onClick={() => setTplEdit('new')}><Plus size={16} aria-hidden />Add template</button>
          </div>
          {tpls.error && <div style={{ marginBottom: 10 }}><RetryAlert message={tplRows ? 'The templates could not be refreshed.' : 'The templates could not be loaded.'} detail={tpls.error} onRetry={tpls.reload} /></div>}
          {(tplRows || tpls.loading) && (
            <div className="card tablewrap">
              <table className="rtable">
                <caption className="sr-only">Message templates</caption>
                <thead><tr><th scope="col">Name</th><th scope="col">Event</th><th scope="col">Title</th><th scope="col">Used by</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {!tplRows && <TableSkeleton cols={5} rows={3} />}
                  {tplRows?.map((t) => {
                    const n = ruleRows?.filter((r) => r.templateId === t.id).length;
                    return (
                      <tr key={t.id}>
                        <td className="cell-title">{t.name}</td>
                        <td data-label="Event">{eventLabel(cfg, t.event)}</td>
                        <td data-label="Title">{t.title}</td>
                        <td data-label="Used by" className="cell-hide-mobile">{n === undefined ? '—' : n === 0 ? <span className="muted">Not used</span> : `${n} rule${n === 1 ? '' : 's'}`}</td>
                        <td data-label="Actions">
                          <div className="tbl-actions">
                            <button className="sm" aria-label={`Edit template ${t.name}`} disabled={busyId === t.id} onClick={() => setTplEdit(t)}><Pencil size={14} aria-hidden />Edit</button>
                            <button className="sm danger" aria-label={`Delete template ${t.name}`} disabled={busyId === t.id} onClick={() => removeTemplate(t)}>{busyId === t.id ? <Spinner size={14} /> : <Trash2 size={14} aria-hidden />}Delete</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {tplRows?.length === 0 && (
                <EmptyState icon={<FileText size={22} />} title="No templates yet" action={<button className="primary" onClick={() => setTplEdit('new')}><Plus size={16} aria-hidden />Add a template</button>}>
                  Rules use the built-in wording until you write your own.
                </EmptyState>
              )}
            </div>
          )}
        </section>
      </div>

      {ruleEdit && (
        <RuleForm rule={ruleEdit === 'new' ? null : ruleEdit} cfg={cfg} tpls={tplRows ?? []} roles={roleRows} rolesError={roles.error} onClose={() => setRuleEdit(null)}
          onDone={() => { setRuleEdit(null); rules.reload(); }} />
      )}
      {tplEdit && <TemplateForm tpl={tplEdit === 'new' ? null : tplEdit} cfg={cfg} onClose={() => setTplEdit(null)} onDone={() => { setTplEdit(null); tpls.reload(); }} />}
    </>
  );
}

function RetryAlert({ message, detail, onRetry }: { message: string; detail: string; onRetry(): void }) {
  return <Alert kind="err">{message} {detail} <button type="button" className="sm" style={{ marginLeft: 8 }} onClick={onRetry}>Retry</button></Alert>;
}

/* ------------------------------------------------------------------------------------------------ rule editor */

function RuleForm({ rule, cfg, tpls, roles, rolesError, onClose, onDone }: { rule: Rule | null; cfg: Cfg; tpls: Tpl[]; roles: Role[]; rolesError: string | null; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ event: rule?.event ?? 'ticket.created', audience: rule?.audience ?? 'requester', audienceId: rule?.audienceId ?? '', condition: rule?.condition ?? 'any', templateId: rule?.templateId ?? '', active: rule?.active ?? true });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const forEvent = tpls.filter((t) => t.event === f.event);
  const roleKnown = roles.some((r) => r.id === f.audienceId);

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    const body = { event: f.event, audience: f.audience, audienceId: f.audience === 'role' ? f.audienceId || null : null, condition: f.event === 'ticket.message' ? f.condition : 'any', templateId: f.templateId || null, active: f.active };
    try {
      await api(rule ? `/admin/notification-rules/${rule.id}` : '/admin/notification-rules', { method: rule ? 'PATCH' : 'POST', body });
      ui.ok(rule ? 'Rule updated.' : 'Rule added.');
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }
  return (
    <Modal title={rule ? 'Edit rule' : 'Add rule'} onClose={onClose}>
      <form onSubmit={submit}>
        <label htmlFor="nr-event">When</label>
        <select id="nr-event" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value, templateId: '', condition: 'any' })}>
          {Object.entries(cfg.events).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          {!(f.event in cfg.events) && <option value={f.event}>{prettify(f.event)}</option>}
        </select>
        {f.event === 'ticket.message' && (
          <>
            <label htmlFor="nr-cond">Only if</label>
            <select id="nr-cond" value={f.condition} onChange={(e) => setF({ ...f, condition: e.target.value })}>{cfg.conditions.map((c) => <option key={c} value={c}>{conditionLabel(c)}</option>)}</select>
          </>
        )}
        <label htmlFor="nr-aud">Notify</label>
        <select id="nr-aud" value={f.audience} onChange={(e) => setF({ ...f, audience: e.target.value })}>
          {cfg.audiences.map((a) => <option key={a} value={a}>{audienceLabel(a)}</option>)}
          {!cfg.audiences.includes(f.audience) && <option value={f.audience}>{audienceLabel(f.audience)}</option>}
        </select>
        {f.audience === 'role' && (
          <>
            <label htmlFor="nr-role">Role</label>
            <select id="nr-role" required value={f.audienceId} onChange={(e) => setF({ ...f, audienceId: e.target.value })} aria-describedby={rolesError ? 'nr-role-err' : undefined}>
              <option value="">Choose…</option>
              {f.audienceId && !roleKnown && <option value={f.audienceId}>Current role (name unavailable)</option>}
              {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
            {rolesError && <div id="nr-role-err" className="field-err">The list of roles could not be loaded: {rolesError}</div>}
          </>
        )}
        <label htmlFor="nr-tpl">Wording</label>
        <select id="nr-tpl" value={f.templateId} onChange={(e) => setF({ ...f, templateId: e.target.value })} aria-describedby="nr-tpl-hint">
          <option value="">Built-in wording</option>
          {forEvent.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <div id="nr-tpl-hint" className="field-hint">{forEvent.length === 0 ? 'You have no templates for this event yet, so the built-in wording is used.' : 'Only templates written for this event are listed.'}</div>
        <label className="perm" style={{ marginTop: 12 }}><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />Active</label>
        <div className="field-hint">Channel: in-app (the only one available today).</div>
        {error && <div style={{ marginTop: 12 }}><Alert kind="err">{error}</Alert></div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? <><Spinner />Saving…</> : 'Save rule'}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------------------------------------ template editor */

type Field = 'title' | 'body';
const MAX_LEN: Record<Field, number> = { title: 200, body: 1000 };
interface PreviewData { title: string; body: string; unknown: string[] }

function TemplateForm({ tpl, cfg, onClose, onDone }: { tpl: Tpl | null; cfg: Cfg; onClose(): void; onDone(): void }) {
  const ui = useUi();
  const [f, setF] = useState({ name: tpl?.name ?? '', event: tpl?.event ?? 'ticket.created', title: tpl?.title ?? '', body: tpl?.body ?? '' });
  const [preview, setPreview] = useState<PreviewData | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewTick, setPreviewTick] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<Field>('body');
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  // where the caret (or selection) last was in each field; a field never focused gets the variable at its end
  const sel = useRef<Record<Field, [number, number] | null>>({ title: null, body: null });
  const pending = useRef<{ field: Field; pos: number } | null>(null);

  useEffect(() => {
    if (!f.title.trim() && !f.body.trim()) { setPreview(null); setPreviewError(null); setPreviewBusy(false); return; }
    let live = true;
    setPreviewBusy(true);
    const t = setTimeout(() => {
      api<PreviewData>('/admin/notifications/preview', { method: 'POST', body: { title: f.title, body: f.body } })
        .then((r) => { if (live) { setPreview(r.data); setPreviewError(null); } })
        .catch((e) => { if (live) setPreviewError(errorText(e)); })
        .finally(() => { if (live) setPreviewBusy(false); });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [f.title, f.body, previewTick]);

  // after a variable is inserted, put the caret right behind it
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const el = p.field === 'title' ? titleRef.current : bodyRef.current;
    if (el) { el.focus(); el.setSelectionRange(p.pos, p.pos); }
  }, [f.title, f.body]);

  const remember = (field: Field, el: HTMLInputElement | HTMLTextAreaElement) => { sel.current[field] = [el.selectionStart ?? el.value.length, el.selectionEnd ?? el.value.length]; };

  function insert(v: string) {
    const token = `{{${v}}}`;
    const field = focus;
    const cur = f[field];
    const [a, b] = sel.current[field] ?? [cur.length, cur.length];
    const start = Math.min(a, cur.length), end = Math.min(Math.max(b, a), cur.length);
    const next = cur.slice(0, start) + token + cur.slice(end);
    if (next.length > MAX_LEN[field]) { ui.err(`The ${field === 'title' ? 'title' : 'message'} has no room for ${token}. The limit is ${MAX_LEN[field]} characters.`); return; }
    const pos = start + token.length;
    sel.current[field] = [pos, pos];
    pending.current = { field, pos };
    setF((s) => ({ ...s, [field]: next }));
  }
  const useDefault = () => { const d = cfg.defaults[f.event]; if (d) setF((s) => ({ ...s, title: d.title, body: d.body })); };

  async function submit(e: FormEvent) {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await api(tpl ? `/admin/notification-templates/${tpl.id}` : '/admin/notification-templates', { method: tpl ? 'PATCH' : 'POST', body: f });
      ui.ok(tpl ? 'Template saved.' : 'Template added.');
      onDone();
    } catch (err) { setError(errorText(err)); setBusy(false); }
  }

  const target = focus === 'title' ? 'title' : 'message';
  return (
    <Modal title={tpl ? `Edit ${tpl.name}` : 'Add template'} onClose={onClose} wide>
      <form onSubmit={submit}>
        <div className="form-grid">
          <div>
            <label htmlFor="nt-name" style={{ marginTop: 0 }}>Name</label>
            <input id="nt-name" required maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </div>
          <div>
            <label htmlFor="nt-event" style={{ marginTop: 0 }}>Event</label>
            <select id="nt-event" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value })}>
              {Object.entries(cfg.events).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              {!(f.event in cfg.events) && <option value={f.event}>{prettify(f.event)}</option>}
            </select>
          </div>
        </div>
        <label htmlFor="nt-title">Title</label>
        <input id="nt-title" ref={titleRef} required maxLength={MAX_LEN.title} value={f.title} onFocus={() => setFocus('title')} onSelect={(e) => remember('title', e.currentTarget)} onBlur={(e) => remember('title', e.currentTarget)}
          onChange={(e) => setF({ ...f, title: e.target.value })} />
        <label htmlFor="nt-body">Message</label>
        <textarea id="nt-body" ref={bodyRef} required rows={3} maxLength={MAX_LEN.body} value={f.body} onFocus={() => setFocus('body')} onSelect={(e) => remember('body', e.currentTarget)} onBlur={(e) => remember('body', e.currentTarget)}
          onChange={(e) => setF({ ...f, body: e.target.value })} aria-describedby="nt-body-count" />
        <div id="nt-body-count" className="field-hint">{f.body.length} of {MAX_LEN.body} characters</div>

        <div role="group" aria-labelledby="nt-vars-h" style={{ marginTop: 12 }}>
          <div id="nt-vars-h" style={{ fontWeight: 600, fontSize: 13 }}>Insert a variable</div>
          <div className="field-hint" style={{ marginTop: 2 }}>It is added where your cursor is, in the {target}. Click in the other field first to add to that one instead.</div>
          <div className="chips" style={{ marginTop: 8 }}>
            {cfg.variables.map((v) => <button type="button" className="chip" key={v} aria-label={`Insert ${v} into the ${target}`} onClick={() => insert(v)}><code>{v}</code></button>)}
          </div>
        </div>
        <div className="mt-sm"><button type="button" className="sm" onClick={useDefault} disabled={!cfg.defaults[f.event]}>Use built-in wording for this event</button></div>

        <div className="card soft mt" aria-busy={previewBusy}>
          <div className="muted" style={{ fontSize: 12 }}>Preview with sample data{previewBusy && !previewError ? ' · updating…' : ''}</div>
          {previewError && (
            <div style={{ margin: '8px 0' }}>
              <Alert kind="err">The preview could not be updated. {preview ? 'What you see below is from your earlier text. ' : ''}{previewError} <button type="button" className="sm" style={{ marginLeft: 8 }} onClick={() => setPreviewTick((n) => n + 1)}>Try again</button></Alert>
            </div>
          )}
          {preview ? (
            <div style={{ opacity: previewError ? 0.5 : 1 }}>
              <strong>{preview.title || '—'}</strong>
              <div style={{ whiteSpace: 'pre-wrap' }}>{preview.body}</div>
            </div>
          ) : !previewError && <div className="muted">Type a title or message to see how it will read.</div>}
          {preview && !previewError && preview.unknown.length > 0 && <div className="field-err" role="status">Unknown variable{preview.unknown.length === 1 ? '' : 's'}: {preview.unknown.join(', ')}. {preview.unknown.length === 1 ? 'It' : 'They'} will not be accepted when you save.</div>}
        </div>

        {error && <div style={{ marginTop: 12 }}><Alert kind="err">{error}</Alert></div>}
        <div className="form-actions">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={busy}>{busy ? <><Spinner />Saving…</> : 'Save template'}</button>
        </div>
      </form>
    </Modal>
  );
}
