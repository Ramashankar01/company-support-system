'use client';
import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { AlertTriangle, ArrowLeft, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/components/auth';

/* ------------------------------------------------------------------------------------------------ errors and data loading */

export function errorText(e: unknown): string {
  if (e instanceof ApiError) {
    if (e.status === 403) return 'You do not have permission to do that.';
    if (e.status === 429) return 'Too many requests. Please wait a moment and try again.';
    return e.details?.length ? `${e.message}: ${e.details.map((d) => `${d.path} ${d.message}`).join('; ')}` : e.message;
  }
  return 'Something went wrong. Check your connection and try again.';
}

/**
 * Loads data on mount and whenever `deps` change. `loading` is true only until the first result for the current deps;
 * `reload()` refetches in the background and keeps the old data on screen (`refreshing`), so forms and scroll position survive.
 * Responses that arrive after a newer request started (or after unmount) are ignored.
 */
export function useLoad<T>(fn: () => Promise<T>, deps: readonly unknown[] = []) {
  const fnRef = useRef(fn); fnRef.current = fn;
  const seq = useRef(0);
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const fetchNow = useCallback((initial: boolean) => {
    const mine = ++seq.current;
    if (initial) { setData(null); setError(null); setLoading(true); } else setRefreshing(true);
    fnRef.current()
      .then((d) => { if (seq.current === mine) { setData(d); setError(null); } })
      .catch((e) => { if (seq.current === mine) setError(errorText(e)); })
      .finally(() => { if (seq.current === mine) { setLoading(false); setRefreshing(false); } });
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { fetchNow(true); return () => { seq.current++; }; }, deps);
  const reload = useCallback(() => fetchNow(false), [fetchNow]);
  return { data, error, loading, refreshing, reload };
}

/** Fetches `url` (null = idle) and re-fetches when it changes. Previous data stays available while loading, so charts dim instead of flashing. */
export function useQuery<T>(url: string | null) {
  const [state, setState] = useState<{ data: T | null; meta: Record<string, unknown> | null; error: string | null; loading: boolean }>({ data: null, meta: null, error: null, loading: !!url });
  useEffect(() => {
    if (!url) return;
    let live = true;
    setState((s) => ({ ...s, loading: true }));
    import('@/lib/api').then(({ api }) => api<T>(url))
      .then((r) => live && setState({ data: r.data as T, meta: (r.meta as Record<string, unknown>) ?? null, error: null, loading: false }))
      .catch((e) => live && setState((s) => ({ ...s, error: errorText(e), loading: false })));
    return () => { live = false; };
  }, [url]);
  return state;
}

export function useDebounced<T>(value: T, ms = 300): T {
  const [v, setV] = useState(value);
  useEffect(() => { const t = setTimeout(() => setV(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}

/* ------------------------------------------------------------------------------------------------ small visual pieces */

const HEX = /^#[0-9a-f]{3,8}$/i;
/** Colours come from tenant data: only accept plain hex values. */
export const safeColor = (c?: string | null) => (c && HEX.test(c) ? c : undefined);

export function Spinner({ size = 16 }: { size?: number }) { return <Loader2 size={size} className="spin" aria-hidden />; }

export function Skeleton({ w, h = 14, style }: { w?: number | string; h?: number | string; style?: CSSProperties }) {
  return <span className="skeleton" aria-hidden style={{ width: w ?? '100%', height: h, ...style }} />;
}

/** Placeholder shaped like a typical page while its data loads. */
export function PageLoading({ rows = 4 }: { rows?: number }) {
  return (
    <div role="status" aria-busy="true" aria-label="Loading">
      <span className="sr-only">Loading</span>
      <div className="page-head"><div style={{ width: 'min(320px, 70%)' }}><Skeleton h={28} /><Skeleton h={14} w="60%" style={{ marginTop: 10 }} /></div></div>
      <div className="card" style={{ display: 'grid', gap: 14 }}>
        {Array.from({ length: rows }, (_, i) => <div key={i} style={{ display: 'grid', gap: 8 }}><Skeleton h={14} w={`${70 - (i % 3) * 15}%`} /><Skeleton h={12} w={`${45 + (i % 2) * 20}%`} /></div>)}
      </div>
    </div>
  );
}

export function TableSkeleton({ cols, rows = 5 }: { cols: number; rows?: number }) {
  return <>{Array.from({ length: rows }, (_, r) => <tr key={r} aria-hidden>{Array.from({ length: cols }, (_, c) => <td key={c}><Skeleton h={14} w={c === 1 ? '80%' : '55%'} /></td>)}</tr>)}</>;
}

export function EmptyState({ icon, title, children, action, as: Heading = 'h2' }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; /** use 'h1' when this IS the page (no-access, not-found, error) */ as?: 'h1' | 'h2' }) {
  return (
    <div className="empty">
      {icon && <div className="ico" aria-hidden>{icon}</div>}
      <Heading>{title}</Heading>
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: 10 }}>{action}</div>}
    </div>
  );
}

export function Alert({ kind = 'err', children, onClose }: { kind?: 'err' | 'ok' | 'warn' | 'info'; children: ReactNode; onClose?: () => void }) {
  const Icon = kind === 'ok' ? CheckCircle2 : kind === 'info' ? Info : AlertTriangle;
  return (
    <div className={`alert ${kind}`} role={kind === 'err' ? 'alert' : 'status'}>
      <Icon size={18} aria-hidden />
      <div className="grow">{children}</div>
      {onClose && <button className="ghost icon sm" aria-label="Dismiss" onClick={onClose} style={{ minHeight: 24, width: 24, boxShadow: 'none' }}><X size={14} /></button>}
    </div>
  );
}

/** Shown when a page's data could not be loaded and there is nothing to show instead. Always offers a way forward. */
export function LoadError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card"><EmptyState icon={<AlertTriangle size={22} />} title="We couldn’t load this page" action={onRetry ? <button onClick={onRetry}>Try again</button> : undefined}>{message}</EmptyState></div>
  );
}

/** A link that looks like a button. (Never wrap a <button> in a <Link>: nested interactive elements break keyboard and screen-reader use.) */
export function LinkButton({ href, children, variant = '', small, icon }: { href: string; children: ReactNode; variant?: 'primary' | 'ghost' | 'danger' | ''; small?: boolean; icon?: ReactNode }) {
  return <Link href={href} className={`btn ${variant} ${small ? 'sm' : ''}`.trim()}>{icon}{children}</Link>;
}

export function initials(name: string) { return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('') || '?'; }
export function Avatar({ name, staff, small }: { name: string; staff?: boolean; small?: boolean }) {
  return <span className={`avatar${small ? ' sm' : ''}${staff ? ' staff' : ''}`} aria-hidden>{initials(name)}</span>;
}

const KIND_TONE: Record<string, string> = { open: 'info', waiting: 'warn', resolved: 'ok', closed: '' };
export function StatusBadge({ name, kind, color }: { name: string; kind?: string; color?: string | null }) {
  const c = safeColor(color);
  return <span className={`badge ${KIND_TONE[kind ?? ''] ?? ''}`}>{c && <span className="dot" style={{ background: c }} aria-hidden />}{name}</span>;
}
export function PriorityTag({ name, color }: { name: string; color?: string | null }) {
  return <span className="row" style={{ gap: 6, flexWrap: 'nowrap' }}><span className="dot" style={{ background: safeColor(color) ?? 'var(--muted)' }} aria-hidden />{name}</span>;
}

/* ------------------------------------------------------------------------------------------------ page header */

export function PageHead({ title, sub, action, back }: { title: string; sub?: ReactNode; action?: ReactNode; back?: { href: string; label: string } }) {
  const { session } = useAuth();
  const org = session?.tenant?.name ?? 'Support';
  useEffect(() => { document.title = `${title} · ${org}`; }, [title, org]);
  return (
    <header className="page-head">
      <div style={{ minWidth: 0 }}>
        {back && <Link href={back.href} className="crumb"><ArrowLeft size={14} aria-hidden />{back.label}</Link>}
        <h1>{title}</h1>
        {sub && <div className="sub">{sub}</div>}
      </div>
      {action && <div className="actions">{action}</div>}
    </header>
  );
}

/* ------------------------------------------------------------------------------------------------ modal with focus trap */

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

/** Open dialogs, oldest first. Only the last one handles Escape and Tab, so a confirm opened from a form does not also close the form. */
const openDialogs: symbol[] = [];
let savedOverflow = '';

export function Modal({ title, onClose, children, wide }: { title: string; onClose(): void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const closeRef = useRef(onClose); closeRef.current = onClose;
  const downOnBackdrop = useRef(false);

  useEffect(() => {
    const root = ref.current!;
    const me = Symbol('dialog');
    openDialogs.push(me);
    const opener = document.activeElement as HTMLElement | null;
    const list = () => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
    // Land on the first field of the form, not on the close button.
    (root.querySelector<HTMLElement>('.dialog-body input:not([type="checkbox"]):not([type="radio"]), .dialog-body textarea, .dialog-body select')
      ?? root.querySelector<HTMLElement>('.dialog-body [data-autofocus]') ?? root.querySelector<HTMLElement>('.dialog-body button, .dialog-body a') ?? list()[0] ?? root).focus();
    const onKey = (e: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== me) return;
      if (e.key === 'Escape') { e.stopPropagation(); closeRef.current(); return; }
      if (e.key !== 'Tab') return;
      const f = list();
      if (!f.length) { e.preventDefault(); return; }
      const first = f[0]!, last = f[f.length - 1]!;
      if (e.shiftKey && (document.activeElement === first || document.activeElement === root)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey);
    if (openDialogs.length === 1) { savedOverflow = document.body.style.overflow; document.body.style.overflow = 'hidden'; } // page scroll is locked while any dialog is open
    return () => {
      document.removeEventListener('keydown', onKey);
      openDialogs.splice(openDialogs.indexOf(me), 1);
      if (openDialogs.length === 0) document.body.style.overflow = savedOverflow;
      opener?.focus?.();
    };
  }, []);

  return (
    <div className={`modal${wide ? ' wide' : ''}`}
      onMouseDown={(e) => { downOnBackdrop.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (downOnBackdrop.current && e.target === e.currentTarget) onClose(); }}>
      <div className="card" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref} tabIndex={-1}>
        <div className="dialog-head"><h2 id={titleId}>{title}</h2><button className="ghost icon" aria-label="Close" onClick={onClose}><X size={18} aria-hidden /></button></div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------ toasts, confirm and prompt dialogs */

type ToastKind = 'ok' | 'err' | 'info';
interface ToastItem { id: number; kind: ToastKind; text: string }
interface ConfirmOptions { title: string; body?: ReactNode; confirmLabel?: string; danger?: boolean }
interface AskOptions extends ConfirmOptions { label: string; placeholder?: string; required?: boolean; multiline?: boolean; initial?: string }
interface UiApi {
  ok(text: string): void; err(text: string): void; info(text: string): void;
  confirm(o: ConfirmOptions): Promise<boolean>;
  ask(o: AskOptions): Promise<string | null>;
}
const UiCtx = createContext<UiApi | null>(null);

type Pending = { kind: 'confirm'; o: ConfirmOptions; done(v: boolean): void } | { kind: 'ask'; o: AskOptions; done(v: string | null): void };

export function UiProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const nextId = useRef(1);

  const push = useCallback((kind: ToastKind, text: string) => {
    const id = nextId.current++;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'err' ? 8000 : 4500);
  }, []);

  const api = useMemo<UiApi>(() => ({
    ok: (t) => push('ok', t), err: (t) => push('err', t), info: (t) => push('info', t),
    confirm: (o) => new Promise<boolean>((resolve) => setPending({ kind: 'confirm', o, done: resolve })),
    ask: (o) => new Promise<string | null>((resolve) => setPending({ kind: 'ask', o, done: resolve })),
  }), [push]);

  return (
    <UiCtx.Provider value={api}>
      {children}
      {pending && <DialogHost pending={pending} close={() => setPending(null)} />}
      <div className="toasts" aria-live="polite" aria-atomic="false">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`} role={t.kind === 'err' ? 'alert' : 'status'}>
            {t.kind === 'ok' ? <CheckCircle2 size={18} aria-hidden /> : t.kind === 'err' ? <AlertTriangle size={18} aria-hidden /> : <Info size={18} aria-hidden />}
            <div className="msg">{t.text}</div>
            <button aria-label="Dismiss" onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))}><X size={14} aria-hidden /></button>
          </div>
        ))}
      </div>
    </UiCtx.Provider>
  );
}

function DialogHost({ pending, close }: { pending: Pending; close(): void }) {
  const [text, setText] = useState(pending.kind === 'ask' ? pending.o.initial ?? '' : '');
  const o = pending.o;
  const finish = (confirmed: boolean) => {
    if (pending.kind === 'confirm') pending.done(confirmed); else pending.done(confirmed ? text.trim() : null);
    close();
  };
  return (
    <Modal title={o.title} onClose={() => finish(false)}>
      <form onSubmit={(e) => { e.preventDefault(); finish(true); }}>
        {o.body && <div className="muted" style={{ marginBottom: 4 }}>{o.body}</div>}
        {pending.kind === 'ask' && (
          <>
            <label htmlFor="dlg-input">{pending.o.label}{!pending.o.required && <span className="opt muted"> (optional)</span>}</label>
            {pending.o.multiline
              ? <textarea id="dlg-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={pending.o.placeholder} required={pending.o.required} />
              : <input id="dlg-input" value={text} onChange={(e) => setText(e.target.value)} placeholder={pending.o.placeholder} required={pending.o.required} />}
          </>
        )}
        <div className="form-actions">
          <button type="button" onClick={() => finish(false)}>Cancel</button>
          <button type="submit" className={o.danger ? 'danger solid' : 'primary'} data-autofocus={o.danger ? undefined : true}>{o.confirmLabel ?? 'Confirm'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function useUi(): UiApi {
  const c = useContext(UiCtx);
  if (!c) throw new Error('useUi outside UiProvider');
  return c;
}
