'use client';
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowUpRight, Bot, Clock, FileText, Lock, Paperclip, Send, Sparkles, Star, X } from 'lucide-react';
import { api, downloadFile, uploadFile } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { fmtDuration, slaSummary, useTicketConfig, type AiAnalysis, type Attachment, type Escalation, type Message, type Ticket } from '@/lib/tickets';
import { attachmentProblem, fmtDateTime, fmtSize, timeAgo } from '@/lib/format';
import { Alert, Avatar, EmptyState, LinkButton, PageHead, PageLoading, PriorityTag, Spinner, StatusBadge, errorText, useLoad, useUi } from '@/components/ui';

interface Rating { rating: number; comment: string | null }
interface Detail { ticket: Ticket; messages: Message[]; attachments: Attachment[]; escalations: Escalation[]; rating: Rating | null; people?: Record<string, string> }
interface UserRef { id: string; name: string; status: string }
type Edit = Partial<Pick<Ticket, 'statusId' | 'priorityId' | 'categoryId' | 'departmentId' | 'assigneeId'>>;

/** Defined at module level on purpose: a component declared inside another component is re-created on every render and loses its state. */
function FileList({ list, onOpen }: { list: Attachment[]; onOpen(a: Attachment): void }) {
  if (!list.length) return null;
  return <div className="files">{list.map((a) => <button key={a.id} className="file" onClick={() => onOpen(a)}><Paperclip size={14} aria-hidden />{a.filename}<span className="muted">{fmtSize(a.size)}</span></button>)}</div>;
}

function SentimentBadge({ score }: { score?: number }) {
  if (score === undefined || typeof score !== 'number') return null;
  const tone = score <= -0.2 ? 'bad' : score >= 0.2 ? 'ok' : '';
  const label = score <= -0.6 ? 'Very negative' : score <= -0.2 ? 'Negative' : score < 0.2 ? 'Neutral' : score < 0.6 ? 'Positive' : 'Very positive';
  return (
    <span
      className={`badge ${tone}`}
      title={`Real-time sentiment score: ${score >= 0 ? '+' : ''}${score.toFixed(2)}`}
      style={{ marginLeft: 8, fontSize: 11, verticalAlign: 'middle' }}
    >
      {label} ({score >= 0 ? '+' : ''}{score.toFixed(2)})
    </span>
  );
}

export function TicketDetail({ id, base }: { id: string; base: '/customer' | '/agent' }) {
  const { can, session } = useAuth();
  const ui = useUi();
  const cfgLoad = useTicketConfig();
  const cfg = cfgLoad.data?.data;
  const detail = useLoad(() => api<Detail>(`/tickets/${encodeURIComponent(id)}`), [id]);
  const staff = can('tickets.view_all');
  const canEdit = staff && can('tickets.edit');
  const canAssign = staff && can('tickets.assign');
  const canNote = can('tickets.note');
  const canEscalate = staff && can('tickets.escalate');
  const aiOn = can('ai.use') && staff;
  const kbOn = can('kb.read') && staff;

  // people the agent may assign to; without users.view the select still shows the current assignee and "me"
  const users = useLoad(() => (can('users.view') && staff ? api<UserRef[]>('/admin/users?limit=200') : Promise.resolve({ data: [] as UserRef[] })), [staff]);
  const analysis = useLoad(() => (aiOn ? api<AiAnalysis | null>(`/tickets/${encodeURIComponent(id)}/ai`) : Promise.resolve({ data: null as AiAnalysis | null })), [id, aiOn]);
  const articles = useLoad(() => (kbOn ? api<{ id: string; slug: string; title: string; snippet: string; visibility: string }[]>(`/tickets/${encodeURIComponent(id)}/kb`) : Promise.resolve({ data: [] as { id: string; slug: string; title: string; snippet: string; visibility: string }[] })), [id, kbOn]);

  const [tab, setTab] = useState<'reply' | 'note'>('reply');
  const [body, setBody] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [fileInput, setFileInput] = useState(0); // bump to reset the <input type=file>
  const [sending, setSending] = useState(false);
  const [edit, setEdit] = useState<Edit>({});
  const [saving, setSaving] = useState(false);
  const [aiBusy, setAiBusy] = useState<'analyze' | 'reply' | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [stars, setStars] = useState(0);
  const [ratingNote, setRatingNote] = useState<string | null>(null);
  const [rated, setRated] = useState(false);
  const composer = useRef<HTMLTextAreaElement>(null);

  const d = detail.data?.data;
  // The API lets the person who opened a ticket reply to it whatever their role says; tickets.reply is only needed to answer someone else's ticket.
  const canReply = can('tickets.reply') || (!!d && d.ticket.requesterId === session?.user.id);
  useEffect(() => { if (d && !canReply && canNote) setTab('note'); }, [d, canReply, canNote]);
  useEffect(() => { setEdit({}); setDraft(null); setBody(''); setFiles([]); }, [id]);

  // A customer may reply while an agent has the ticket open (and the other way round): keep the thread fresh without disturbing what is being typed.
  const reload = detail.reload;
  useEffect(() => {
    const tick = () => { if (document.visibilityState === 'visible') reload(); };
    const t = setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', tick); };
  }, [reload]);

  const people = d?.people ?? {};
  const nameOf = (uid: string | null) => (uid ? (uid === session?.user.id ? 'You' : people[uid] ?? users.data?.data.find((u) => u.id === uid)?.name ?? 'Support team') : 'System');
  const files$ = useMemo(() => d?.attachments ?? [], [d]);

  if ((detail.loading && !d) || (cfgLoad.loading && !cfg)) return <PageLoading rows={3} />;
  if (!d && detail.error) {
    return (
      <div className="narrow-col"><div className="card"><EmptyState title="We couldn’t open this ticket" action={<div className="row"><button onClick={detail.reload}>Try again</button><LinkButton href={base} variant="primary">Back to tickets</LinkButton></div>}>{detail.error}</EmptyState></div></div>
    );
  }
  if (!cfg && cfgLoad.error) return <div className="narrow-col"><Alert>{cfgLoad.error} <button className="sm" onClick={cfgLoad.reload} style={{ marginLeft: 8 }}>Retry</button></Alert></div>;
  if (!d || !cfg) return <PageLoading rows={3} />;

  const t = d.ticket;
  const status = cfg.statuses.find((s) => s.id === t.statusId);
  const priority = cfg.priorities.find((p) => p.id === t.priorityId);
  const closed = status?.kind === 'closed';
  const open = ['open', 'waiting'].includes(status?.kind ?? '');
  const level = cfg.levels.find((l) => l.id === t.levelId);
  const nextLevel = cfg.levels.find((l) => l.id === level?.escalatesToId);
  const sla = slaSummary(t, open);
  const category = cfg.categories.find((c) => c.id === t.categoryId);
  const dept = cfg.departments.find((x) => x.id === t.departmentId);
  const shownFields = cfg.fields.filter((f) => t.fieldValues[f.key] !== undefined);
  const cur = <K extends keyof Edit>(k: K): Ticket[K] => (edit[k] !== undefined ? edit[k] : t[k]) as Ticket[K];
  const dirty = (Object.keys(edit) as (keyof Edit)[]).some((k) => edit[k] !== t[k]);
  const attachmentsFor = (messageId: string | null) => files$.filter((a) => a.messageId === messageId);
  const mayCompose = !closed && (canReply || canNote);

  async function save() {
    const patch: Record<string, unknown> = {};
    for (const k of ['statusId', 'priorityId', 'categoryId', 'departmentId'] as const) if (edit[k] !== undefined && edit[k] !== t[k]) patch[k] = edit[k];
    const newStatus = cfg!.statuses.find((s) => s.id === patch.statusId);
    if (newStatus?.kind === 'closed' && !(await ui.confirm({ title: 'Close this ticket?', body: 'Nobody will be able to reply once it is closed.', confirmLabel: 'Close ticket', danger: true }))) return;
    setSaving(true);
    try {
      if (Object.keys(patch).length) await api(`/tickets/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
      if (edit.assigneeId !== undefined && edit.assigneeId !== t.assigneeId) await api(`/tickets/${encodeURIComponent(id)}/assignee`, { method: 'PUT', body: { assigneeId: edit.assigneeId } });
      setEdit({});
      ui.ok('Ticket updated');
      detail.reload();
    } catch (e) { ui.err(errorText(e)); }
    setSaving(false);
  }

  async function assignToMe() {
    if (!session) return;
    setSaving(true);
    try { await api(`/tickets/${encodeURIComponent(id)}/assignee`, { method: 'PUT', body: { assigneeId: session.user.id } }); setEdit((e) => ({ ...e, assigneeId: undefined })); ui.ok('Assigned to you'); detail.reload(); }
    catch (e) { ui.err(errorText(e)); }
    setSaving(false);
  }

  async function escalate() {
    const reason = await ui.ask({ title: `Escalate to ${nextLevel?.name}`, body: `This moves the ticket from ${level?.name} to ${nextLevel?.name} and notifies them.`, label: 'Reason', placeholder: 'Why does this need a higher level?', confirmLabel: 'Escalate', multiline: true });
    if (reason === null) return;
    try { await api(`/tickets/${encodeURIComponent(id)}/escalate`, { method: 'POST', body: { reason: reason || 'manual escalation' } }); ui.ok(`Escalated to ${nextLevel?.name}`); detail.reload(); }
    catch (e) { ui.err(errorText(e)); }
  }

  async function runAnalysis() {
    setAiBusy('analyze'); setAiError(null);
    try { await api(`/tickets/${encodeURIComponent(id)}/ai/analyze`, { method: 'POST', body: {} }); analysis.reload(); } catch (e) { setAiError(errorText(e)); }
    setAiBusy(null);
  }
  async function suggestReply() {
    setAiBusy('reply'); setAiError(null);
    try { const r = await api<{ reply: string }>(`/tickets/${encodeURIComponent(id)}/ai/suggest-reply`, { method: 'POST', body: {} }); setDraft(r.data.reply); } catch (e) { setAiError(errorText(e)); }
    setAiBusy(null);
  }
  async function useDraft() {
    if (draft === null) return;
    if (body.trim() && !(await ui.confirm({ title: 'Replace what you have typed?', body: 'Your reply box already has text. Using the AI draft replaces it.', confirmLabel: 'Replace' }))) return;
    setBody(draft); setTab('reply'); setDraft(null);
    requestAnimationFrame(() => composer.current?.focus());
  }

  async function submitRating() {
    try {
      await api(`/tickets/${encodeURIComponent(id)}/rating`, { method: 'POST', body: { rating: stars || d!.rating?.rating, comment: (ratingNote ?? d!.rating?.comment ?? '') || null } });
      setRated(true); ui.ok('Thank you for your feedback'); detail.reload();
    } catch (e) { ui.err(errorText(e)); }
  }

  function pickFiles(list: FileList | null) {
    const next = [...files];
    for (const f of [...(list ?? [])]) {
      const problem = attachmentProblem(f);
      if (problem) ui.err(problem); else if (next.length < 10 && !next.some((x) => x.name === f.name && x.size === f.size)) next.push(f);
    }
    setFiles(next); setFileInput((n) => n + 1);
  }

  async function send(e?: FormEvent) {
    e?.preventDefault();
    if (!body.trim() || sending) return;
    setSending(true);
    try {
      const m = await api<Message>(`/tickets/${encodeURIComponent(id)}/messages`, { method: 'POST', body: { body, internal: tab === 'note' } });
      const failed: string[] = [];
      for (const f of files) { try { await uploadFile(`/tickets/${encodeURIComponent(id)}/attachments`, f, { messageId: m.data.id }); } catch { failed.push(f.name); } }
      if (failed.length) ui.err(`Your message was sent, but these files could not be attached: ${failed.join(', ')}`); else ui.ok(tab === 'note' ? 'Note added' : 'Reply sent');
      setBody(''); setFiles([]);
      detail.reload();
    } catch (err) { ui.err(errorText(err)); }
    setSending(false);
  }
  const onComposerKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void send(); } };
  const onTabKey = (e: KeyboardEvent) => { if (canReply && canNote && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) { e.preventDefault(); setTab((x) => (x === 'reply' ? 'note' : 'reply')); } };
  const download = (a: Attachment) => downloadFile(`/tickets/${encodeURIComponent(id)}/attachments/${a.id}`, a.filename).catch((err) => ui.err(errorText(err)));

  const a = analysis.data?.data;
  const riskTone = !a ? '' : a.riskScore >= 70 ? 'bad' : a.riskScore >= 40 ? 'warn' : 'ok';
  const requesterName = nameOf(t.requesterId);
  const assignableUsers = (users.data?.data ?? []).filter((u) => u.status === 'active' || u.id === t.assigneeId);
  const assigneeOptions = [...assignableUsers.map((u) => ({ id: u.id, name: u.name })),
    ...(session && !assignableUsers.some((u) => u.id === session.user.id) ? [{ id: session.user.id, name: `${session.user.name} (you)` }] : []),
    ...(t.assigneeId && !assignableUsers.some((u) => u.id === t.assigneeId) && t.assigneeId !== session?.user.id ? [{ id: t.assigneeId, name: people[t.assigneeId] ?? 'Current assignee' }] : [])]
    .sort((x, y) => x.name.localeCompare(y.name));

  return (
    <>
      <PageHead title={t.subject} back={{ href: base, label: staff ? 'Ticket queue' : 'My tickets' }}
        sub={<span className="ticket-title"><span className="num">#{t.number}</span>{status && <StatusBadge name={status.name} kind={status.kind} color={status.color} />}{priority && <PriorityTag name={priority.name} color={priority.color} />}<span>Opened {timeAgo(t.createdAt)} by {requesterName}</span></span>} />

      <div className={`ticket-layout${staff ? '' : ' single'}`}>
        <div className="thread" style={{ minWidth: 0 }}>
          <div className="msg">
            <Avatar name={requesterName} />
            <div className="bubble">
              <div className="meta">
                <span><b>{requesterName}</b>{staff && aiOn && a && <SentimentBadge score={a.sentimentTrend[0]} />}</span>
                <time dateTime={t.createdAt} title={fmtDateTime(t.createdAt)}>{timeAgo(t.createdAt)}</time>
              </div>
              <div className="body">{t.description}</div>
              <FileList list={attachmentsFor(null)} onOpen={download} />
              {shownFields.length > 0 && (
                <dl className="kv" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                  {shownFields.flatMap((f) => [
                    <dt key={`${f.id}k`}>{f.label}</dt>,
                    <dd key={`${f.id}v`}>{String(Array.isArray(t.fieldValues[f.key]) ? (t.fieldValues[f.key] as string[]).join(', ') : t.fieldValues[f.key])}</dd>,
                  ])}
                </dl>
              )}
            </div>
          </div>

          {(() => {
            let custMsgIdx = 0;
            return d.messages.map((m) => {
              if (m.kind === 'system') {
                return (
                  <div key={m.id} className="event"><span>{m.body} · <time dateTime={m.createdAt} title={fmtDateTime(m.createdAt)}>{timeAgo(m.createdAt)}</time></span></div>
                );
              }
              const isCustomer = m.authorId === t.requesterId;
              const sentimentIdx = isCustomer ? ++custMsgIdx : null;
              return (
                <div key={m.id} className={`msg${m.kind === 'internal' ? ' internal' : ''}${m.authorId === session?.user.id ? ' mine' : ''}`}>
                  <Avatar name={nameOf(m.authorId)} staff={!isCustomer} />
                  <div className="bubble">
                    <div className="meta">
                      <span>
                        <b>{nameOf(m.authorId)}</b>
                        {m.kind === 'internal' && <span className="badge warn" style={{ marginLeft: 8 }}><Lock size={11} aria-hidden />Internal note</span>}
                        {staff && aiOn && a && isCustomer && sentimentIdx !== null && <SentimentBadge score={a.sentimentTrend[sentimentIdx]} />}
                      </span>
                      <time dateTime={m.createdAt} title={fmtDateTime(m.createdAt)}>{timeAgo(m.createdAt)}</time>
                    </div>
                    <div className="body">{m.body}</div>
                    <FileList list={attachmentsFor(m.id)} onOpen={download} />
                  </div>
                </div>
              );
            });
          })()}

          {!staff && (status?.kind === 'resolved' || status?.kind === 'closed') && (
            <section className="card" aria-labelledby="rate-h">
              <h2 id="rate-h">How did we do?</h2>
              <p className="muted">Your feedback helps us improve.</p>
              <div className="stars" role="radiogroup" aria-label="Rating from 1 to 5">
                {[1, 2, 3, 4, 5].map((n) => {
                  const value = stars || d.rating?.rating || 0;
                  return (
                    <button key={n} role="radio" aria-checked={value === n} tabIndex={value === n || (!value && n === 1) ? 0 : -1} aria-label={`${n} star${n > 1 ? 's' : ''}`} data-on={n <= value} onClick={() => setStars(n)}
                      onKeyDown={(e) => { if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); setStars(Math.min(5, (value || 0) + 1)); } if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); setStars(Math.max(1, (value || 2) - 1)); } }}>
                      <Star size={26} fill={n <= value ? 'currentColor' : 'none'} aria-hidden />
                    </button>
                  );
                })}
              </div>
              <label htmlFor="rn">Comment <span className="opt muted">(optional)</span></label>
              <textarea id="rn" rows={2} maxLength={1000} value={ratingNote ?? d.rating?.comment ?? ''} onChange={(e) => setRatingNote(e.target.value)} />
              <div className="row mt-sm"><button className="primary" disabled={!(stars || d.rating?.rating)} onClick={submitRating}>{d.rating || rated ? 'Update rating' : 'Send rating'}</button></div>
            </section>
          )}

          {closed && <div className="card soft muted" role="status">This ticket is closed. If you still need help, create a new ticket and mention #{t.number}.</div>}
          {!closed && !mayCompose && <div className="card soft muted">You can read this ticket but your role cannot reply to it.</div>}
          {mayCompose && (
            <form className={`card composer${tab === 'note' ? ' note' : ''}`} onSubmit={send} aria-label="Write a message">
              {canReply && canNote && (
                <div className="tabs" role="tablist" aria-label="Message type" onKeyDown={onTabKey}>
                  <button type="button" role="tab" id="tab-reply" aria-selected={tab === 'reply'} aria-controls="composer-panel" tabIndex={tab === 'reply' ? 0 : -1} onClick={() => setTab('reply')}>Reply to customer</button>
                  <button type="button" role="tab" id="tab-note" className="note" aria-selected={tab === 'note'} aria-controls="composer-panel" tabIndex={tab === 'note' ? 0 : -1} onClick={() => setTab('note')}><Lock size={13} aria-hidden style={{ marginRight: 6 }} />Internal note</button>
                </div>
              )}
              <div id="composer-panel" role={canReply && canNote ? 'tabpanel' : undefined} aria-labelledby={canReply && canNote ? `tab-${tab}` : undefined}>
                <label htmlFor="reply" className="sr-only">{tab === 'note' ? 'Internal note, not visible to the customer' : 'Reply'}</label>
                <textarea id="reply" ref={composer} required value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onComposerKey} maxLength={20000}
                  placeholder={tab === 'note' ? 'Write a note only your team can see…' : staff ? 'Write a reply to the customer…' : 'Write your reply…'} />
              </div>
              {files.length > 0 && <div className="files" style={{ padding: '0 14px 10px', margin: 0 }}>{files.map((f) => <span key={f.name + f.size} className="badge"><FileText size={12} aria-hidden />{f.name}<button type="button" className="ghost icon" style={{ minHeight: 20, width: 20, boxShadow: 'none' }} aria-label={`Remove ${f.name}`} onClick={() => setFiles(files.filter((x) => x !== f))}><X size={12} aria-hidden /></button></span>)}</div>}
              <div className="bar">
                <label className="btn sm" style={{ margin: 0, cursor: 'pointer' }}><Paperclip size={15} aria-hidden />Attach<input key={fileInput} type="file" multiple className="sr-only" onChange={(e) => pickFiles(e.target.files)} aria-label="Attach files" /></label>
                <span className="muted" style={{ fontSize: 12.5 }}>{tab === 'note' ? 'Only staff can see notes.' : <>Press <kbd>Ctrl</kbd> <kbd>Enter</kbd> to send</>}</span>
                <button className="primary" style={{ marginLeft: 'auto' }} disabled={sending || !body.trim()}>{sending ? <><Spinner />Sending…</> : <><Send size={15} aria-hidden />{tab === 'note' ? 'Add note' : 'Send reply'}</>}</button>
              </div>
            </form>
          )}
        </div>

        {staff && (
          <aside className="ticket-side" aria-label="Ticket details">
            <section className="card" aria-labelledby="props-h">
              <h2 id="props-h">Properties</h2>
              <label htmlFor="st">Status</label>
              <select id="st" disabled={!canEdit || saving} value={cur('statusId')} onChange={(e) => setEdit({ ...edit, statusId: e.target.value })}>{cfg.statuses.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
              <label htmlFor="pr">Priority</label>
              <select id="pr" disabled={!canEdit || saving} value={cur('priorityId')} onChange={(e) => setEdit({ ...edit, priorityId: e.target.value })}>{cfg.priorities.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <label htmlFor="ct">Category</label>
              <select id="ct" disabled={!canEdit || saving} value={cur('categoryId') ?? ''} onChange={(e) => setEdit({ ...edit, categoryId: e.target.value || null })}>
                <option value="">None</option>{cfg.categories.map((c) => <option key={c.id} value={c.id}>{c.parentId ? '— ' : ''}{c.name}</option>)}
              </select>
              <label htmlFor="dp">Department</label>
              <select id="dp" disabled={!canEdit || saving} value={cur('departmentId') ?? ''} onChange={(e) => setEdit({ ...edit, departmentId: e.target.value || null })}>
                <option value="">None</option>{cfg.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
              <label htmlFor="as">Assignee</label>
              <select id="as" disabled={!canAssign || saving} value={cur('assigneeId') ?? ''} onChange={(e) => setEdit({ ...edit, assigneeId: e.target.value || null })}>
                <option value="">Unassigned</option>{assigneeOptions.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <div className="row mt">
                <button className="primary grow" disabled={!dirty || saving} onClick={save}>{saving ? <><Spinner />Saving…</> : 'Save changes'}</button>
                {dirty && <button onClick={() => setEdit({})} disabled={saving}>Discard</button>}
                {canAssign && session && t.assigneeId !== session.user.id && !dirty && <button onClick={assignToMe} disabled={saving}>Assign to me</button>}
              </div>
              {!canEdit && <p className="field-hint">Your role can read this ticket but not change it.</p>}
            </section>

            <section className="card" aria-labelledby="sla-h">
              <h2 id="sla-h">Service level</h2>
              <div className={`sla ${sla.tone}`}><Clock size={16} aria-hidden />{sla.label}</div>
              <dl className="kv" style={{ marginTop: 12 }}>
                <dt>Level</dt><dd>{level?.name ?? '—'}{t.levelEnteredAt && level ? <span className="muted"> · for {fmtDuration(Date.now() - new Date(t.levelEnteredAt).getTime())}</span> : null}</dd>
              </dl>
              {canEscalate && open && (
                <button className="btn-block" style={{ marginTop: 12 }} disabled={!nextLevel} title={nextLevel ? undefined : level ? 'Already at the top of the escalation chain' : 'This ticket has no hierarchy level'} onClick={escalate}>
                  <ArrowUpRight size={16} aria-hidden />{nextLevel ? `Escalate to ${nextLevel.name}` : 'Cannot escalate further'}
                </button>
              )}
              {d.escalations.length > 0 && (
                <ul className="muted" style={{ paddingLeft: 18, margin: '12px 0 0', fontSize: 13 }}>
                  {d.escalations.map((e) => <li key={e.id}>{cfg.levels.find((l) => l.id === e.fromLevelId)?.name ?? '?'} → {cfg.levels.find((l) => l.id === e.toLevelId)?.name ?? '?'} ({e.auto ? 'automatic' : `by ${nameOf(e.actorId)}`}): {e.reason}</li>)}
                </ul>
              )}
            </section>

            {aiOn && (
              <section className="card" aria-labelledby="ai-h" aria-live="polite">
                <h2 id="ai-h" className="row" style={{ gap: 8 }}><Bot size={16} aria-hidden />AI assistant</h2>
                <p className="field-hint" style={{ marginTop: -4 }}>Suggestions only. You decide.</p>
                {a ? (
                  <>
                    {(a.riskScore >= 70 || a.riskAlertedAt) && (
                      <div style={{ background: 'var(--danger-soft, #fef2f2)', border: '1px solid var(--danger, #ef4444)', borderRadius: 6, padding: '8px 10px', margin: '8px 0', display: 'flex', alignItems: 'center', gap: 8, color: 'var(--danger, #b91c1c)' }}>
                        <AlertTriangle size={16} aria-hidden style={{ flexShrink: 0 }} />
                        <div style={{ fontSize: 12 }}>
                          <strong>Supervisor Alert Active</strong>
                          <div>{a.riskAlertedAt ? `Automated alert dispatched ${timeAgo(a.riskAlertedAt)}` : 'Escalation risk exceeds safety threshold (≥70%)'}</div>
                        </div>
                      </div>
                    )}
                    <div className="row spread"><strong>Escalation risk</strong><span className={`badge ${riskTone}`}>{a.riskScore}%</span></div>
                    <div className="meter mt-sm" role="img" aria-label={`Risk ${a.riskScore} percent`} style={{ color: `var(--${riskTone === 'bad' ? 'danger' : riskTone === 'warn' ? 'warn' : 'ok'})` }}><div style={{ width: `${a.riskScore}%` }} /></div>
                    <p style={{ margin: '10px 0 4px' }}>Sentiment: <strong>{a.sentiment.replace('_', ' ')}</strong>{a.sentimentTrend.length > 1 && <span className="muted"> ({a.sentimentTrend.map((x) => x.toFixed(1)).join(' → ')})</span>}</p>
                    {(a.emotion || a.intent) && <div className="muted">{[a.emotion, a.intent].filter(Boolean).join(' · ')}</div>}
                    {a.summary && <p style={{ margin: '8px 0' }}>{a.summary}</p>}
                    {a.riskFactors.length > 0 && <ul className="muted" style={{ paddingLeft: 18, margin: '4px 0', fontSize: 13 }}>{a.riskFactors.slice(0, 4).map((f) => <li key={f.name}>{f.name}: {f.detail}</li>)}</ul>}
                    {canEdit && (a.suggestions.categoryId || a.suggestions.departmentId || a.suggestions.priorityId) && (
                      <div className="mt-sm">
                        <div className="muted" style={{ fontSize: 12.5 }}>Suggested changes (click to stage, then save)</div>
                        <div className="chips" style={{ marginTop: 6 }}>
                          {a.suggestions.categoryId && a.suggestions.categoryId !== cur('categoryId') && <button className="chip" onClick={() => setEdit({ ...edit, categoryId: a.suggestions.categoryId! })}><Sparkles size={13} aria-hidden />Category: {cfg.categories.find((c) => c.id === a.suggestions.categoryId)?.name}</button>}
                          {a.suggestions.departmentId && a.suggestions.departmentId !== cur('departmentId') && <button className="chip" onClick={() => setEdit({ ...edit, departmentId: a.suggestions.departmentId! })}><Sparkles size={13} aria-hidden />Department: {cfg.departments.find((x) => x.id === a.suggestions.departmentId)?.name}</button>}
                          {a.suggestions.priorityId && a.suggestions.priorityId !== cur('priorityId') && <button className="chip" onClick={() => setEdit({ ...edit, priorityId: a.suggestions.priorityId! })}><Sparkles size={13} aria-hidden />Priority: {cfg.priorities.find((p) => p.id === a.suggestions.priorityId)?.name}</button>}
                        </div>
                      </div>
                    )}
                    <div className="field-hint">Analysed {timeAgo(a.updatedAt)} · {a.model}</div>
                  </>
                ) : <p className="muted">{analysis.loading ? 'Loading…' : 'Not analysed yet.'}</p>}
                <div className="row mt-sm">
                  <button disabled={aiBusy !== null} onClick={runAnalysis}>{aiBusy === 'analyze' ? <><Spinner />Analysing…</> : a ? 'Re-analyse' : 'Analyse'}</button>
                  {canReply && !closed && <button disabled={aiBusy !== null} onClick={suggestReply}>{aiBusy === 'reply' ? <><Spinner />Drafting…</> : <><Sparkles size={15} aria-hidden />Suggest reply</>}</button>}
                </div>
                {aiError && <div className="mt-sm"><Alert>{aiError}</Alert></div>}
                {draft !== null && (
                  <div className="mt-sm">
                    <label htmlFor="draft" style={{ marginTop: 0 }}>Draft reply</label>
                    <textarea id="draft" rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} />
                    <div className="row mt-sm"><button className="primary sm" onClick={useDraft}>Use this reply</button><button className="sm" disabled={aiBusy !== null} onClick={suggestReply}>Regenerate</button><button className="sm ghost" onClick={() => setDraft(null)}>Discard</button></div>
                  </div>
                )}
              </section>
            )}

            {kbOn && (articles.data?.data.length ?? 0) > 0 && (
              <section className="card" aria-labelledby="kb-h">
                <h2 id="kb-h">Help articles</h2>
                {articles.data!.data.map((x) => (
                  <div key={x.id} className="kb-hit">
                    <a href={`/kb/${x.slug}`} target="_blank" rel="noopener noreferrer" style={{ fontWeight: 600 }}>{x.title}</a>{x.visibility === 'internal' && <span className="badge" style={{ marginLeft: 6 }}>staff only</span>}
                    <div className="muted" style={{ fontSize: 13 }}>{x.snippet}</div>
                    {x.visibility === 'public' && canReply && <button className="sm" style={{ marginTop: 6 }} onClick={() => { setTab('reply'); setBody((b) => `${b}${b && !b.endsWith('\n') ? '\n\n' : ''}${x.title}: ${window.location.origin}/kb/${x.slug}`); composer.current?.focus(); }}>Insert link in reply</button>}
                  </div>
                ))}
              </section>
            )}

            <section className="card" aria-labelledby="info-h">
              <h2 id="info-h">Details</h2>
              <dl className="kv">
                <dt>Requester</dt><dd>{requesterName}</dd>
                <dt>Department</dt><dd>{dept?.name ?? '—'}</dd>
                <dt>Category</dt><dd>{category?.name ?? '—'}</dd>
                <dt>Created</dt><dd>{fmtDateTime(t.createdAt)}</dd>
                <dt>First response</dt><dd>{fmtDateTime(t.firstResponseAt)}</dd>
                <dt>Resolved</dt><dd>{fmtDateTime(t.resolvedAt)}</dd>
              </dl>
            </section>
          </aside>
        )}
      </div>
    </>
  );
}
