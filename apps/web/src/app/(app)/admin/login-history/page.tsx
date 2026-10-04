'use client';
import { useState } from 'react';
import { CheckCircle2, Clock, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDateTime, timeAgo } from '@/lib/format';
import { Alert, EmptyState, PageHead, Spinner, TableSkeleton, useLoad } from '@/components/ui';

interface Row { id: string; email: string; success: boolean; reason: string | null; ip: string | null; userAgent: string | null; createdAt: string }

const REASON: Record<string, string> = {
  bad_password: 'Wrong password', unknown_user: 'Unknown account', locked: 'Account locked', disabled: 'Account disabled', tenant_inactive: 'Organization inactive',
  mfa_pending: 'Password accepted, waiting for second step', bad_mfa: 'Wrong verification code',
};
const LIMIT = 50;
/** One line that never widens the table: long values are cut with an ellipsis and the full text is in the tooltip. */
const clip = (max: number) => ({ display: 'block', maxWidth: max, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const);

function Result({ r }: { r: Row }) {
  if (r.success) return <span className="badge ok"><CheckCircle2 size={14} aria-hidden />Signed in</span>;
  if (r.reason === 'mfa_pending') return <span className="badge" style={{ whiteSpace: 'normal', lineHeight: 1.3 }}><Clock size={14} aria-hidden />{REASON.mfa_pending}</span>;
  return <span className="badge bad" style={{ whiteSpace: 'normal', lineHeight: 1.3 }}><XCircle size={14} aria-hidden />Failed: {REASON[r.reason ?? ''] ?? r.reason ?? 'unknown reason'}</span>;
}

export default function LoginHistory() {
  const [failedOnly, setFailedOnly] = useState(false);
  const [page, setPage] = useState(0);
  const list = useLoad(() => api<Row[]>(`/admin/login-history?limit=${LIMIT}&offset=${page * LIMIT}${failedOnly ? '&failed=true' : ''}`), [failedOnly, page]);
  // While an error is showing the table is not rendered at all, so old rows can never pass for current ones.
  const rows = list.data?.data ?? [];
  const total = list.data?.meta?.total ?? 0;
  const from = total === 0 ? 0 : page * LIMIT + 1, to = Math.min(total, page * LIMIT + rows.length);
  const loading = list.loading;
  const show = (only: boolean) => { setFailedOnly(only); setPage(0); };

  return (
    <>
      <PageHead title="Sign-in history" sub={list.data && !list.error ? `${total} attempt${total === 1 ? '' : 's'}${failedOnly ? ' failed' : ''}` : ' '} />

      <div className="toolbar">
        <div className="chips" role="group" aria-label="Show">
          <button className="chip" aria-pressed={!failedOnly} onClick={() => show(false)}>All attempts</button>
          <button className="chip" aria-pressed={failedOnly} onClick={() => show(true)}>Failed only</button>
        </div>
        <button className="icon" style={{ marginLeft: 'auto' }} aria-label="Refresh the list" title="Refresh" onClick={() => list.reload()} disabled={loading || list.refreshing}><RefreshCw size={16} className={list.refreshing ? 'spin' : ''} aria-hidden /></button>
      </div>

      {list.error && (
        <div style={{ marginBottom: 12 }}>
          <Alert>
            <span className="row spread" style={{ flexWrap: 'nowrap' }}>
              <span>{list.error}</span>
              <button className="sm" onClick={() => list.reload()} disabled={list.refreshing}>{list.refreshing && <Spinner size={14} />}Retry</button>
            </span>
          </Alert>
        </div>
      )}

      {!list.error && <div className="card tablewrap" aria-busy={loading}>
        <table className="rtable">
          <caption className="sr-only">Sign-in attempts, newest first</caption>
          <thead><tr><th scope="col">Account</th><th scope="col">Result</th><th scope="col">When</th><th scope="col">Network address</th><th scope="col" className="cell-hide-mobile">Device</th></tr></thead>
          <tbody>
            {loading && <TableSkeleton cols={5} />}
            {!loading && rows.map((r) => (
              <tr key={r.id}>
                <td className="cell-title"><span style={clip(280)} title={r.email}>{r.email}</span></td>
                <td data-label="Result"><Result r={r} /></td>
                <td data-label="When"><time dateTime={r.createdAt} title={timeAgo(r.createdAt)}>{fmtDateTime(r.createdAt)}</time></td>
                <td data-label="Network address" className="num">{r.ip ? <span style={clip(180)} title={r.ip}>{r.ip}</span> : <span className="muted">—</span>}</td>
                <td data-label="Device" className="cell-hide-mobile muted">{r.userAgent ? <span style={clip(260)} title={r.userAgent}>{r.userAgent}</span> : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && rows.length === 0 && (
          failedOnly
            ? <EmptyState icon={<ShieldCheck size={22} />} title="No failed sign-ins" action={<button onClick={() => show(false)}>Show all attempts</button>}>Nobody has failed to sign in.</EmptyState>
            : <EmptyState icon={<ShieldCheck size={22} />} title="No sign-in attempts recorded">Attempts appear here as people sign in to this organization.</EmptyState>
        )}
      </div>}

      {total > LIMIT && !list.error && (
        <div className="row spread mt">
          <span className="muted" aria-live="polite">Showing {from}–{to} of {total}</span>
          <div className="row"><button disabled={page === 0 || loading} onClick={() => setPage(page - 1)}>Previous</button><button disabled={(page + 1) * LIMIT >= total || loading} onClick={() => setPage(page + 1)}>Next</button></div>
        </div>
      )}
    </>
  );
}
