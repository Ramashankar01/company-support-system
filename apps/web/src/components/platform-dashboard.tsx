'use client';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { api } from '@/lib/api';
import { fmtDate } from '@/lib/format';
import { BarList, ChartCard, DataTable, StatTile } from '@/components/charts';
import { Alert, LoadError, PageHead, Skeleton, Spinner, useLoad } from '@/components/ui';

interface Platform {
  totals: { tenants: number; activeTenants: number; tenantsByStatus: Record<string, number>; users: number; tickets: number; tickets30d: number; aiCalls30d: number; aiTokens30d: number; storageBytes: number };
  health: { status: 'ok' | 'attention'; dbLatencyMs: number; uptimeSeconds: number; memoryMb: number; failedJobs: number; pendingJobs: number; failedAiCalls24h: number };
  tenants: { id: string; name: string; slug: string; status: string; plan: string | null; createdAt: string; users: number; tickets: number; aiTokens30d: number; storageBytes: number }[];
}

const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : String(n));
const uptime = (s: number) => (s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${(s / 3600).toFixed(1)} h` : `${(s / 86400).toFixed(1)} d`);

const TITLE = 'Platform overview';
const SUB = 'All organizations';

export function PlatformDashboard() {
  const load = useLoad(() => api<Platform>('/platform/dashboard'));
  const d = load.data?.data;

  if (!d) {
    // The page chrome stays so a failure never traps anyone: retry from here, or leave through the menu.
    if (load.error && !load.refreshing) return <><PageHead title={TITLE} sub={SUB} /><LoadError message={load.error} onRetry={() => load.reload()} /></>;
    return <DashboardSkeleton />;
  }

  const t = d.totals, h = d.health;
  const top = (pick: (x: Platform['tenants'][number]) => number) => [...d.tenants].sort((a, b) => pick(b) - pick(a)).filter((x) => pick(x) > 0).slice(0, 8).map((x) => ({ label: x.name, value: pick(x) }));

  return (
    <>
      <PageHead title={TITLE} sub={SUB}
        action={(
          <button onClick={() => load.reload()} disabled={load.refreshing} aria-busy={load.refreshing}>
            {load.refreshing ? <Spinner /> : <RefreshCw size={16} aria-hidden />}{load.refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        )} />
      {load.error && (
        <div style={{ marginBottom: 12 }}>
          <Alert>The overview could not be refreshed, so these numbers may be out of date. {load.error}{' '}
            <button className="sm" style={{ marginLeft: 8 }} disabled={load.refreshing} onClick={() => load.reload()}>{load.refreshing && <Spinner size={14} />}Retry</button>
          </Alert>
        </div>
      )}
      <div className="viz-tiles" aria-busy={load.refreshing}>
        <StatTile label="Tenants" value={String(t.tenants)} hint={`${t.activeTenants} active`} />
        <StatTile label="Users" value={String(t.users)} />
        <StatTile label="Tickets" value={compact(t.tickets)} hint={`${t.tickets30d} in the last 30 days`} />
        <StatTile label="AI requests (30 d)" value={compact(t.aiCalls30d)} hint={`${compact(t.aiTokens30d)} tokens`} />
        <StatTile label="Storage used" value={bytes(t.storageBytes)} />
        <StatTile label="Failed jobs" value={String(h.failedJobs)} hint={`${h.pendingJobs} pending webhook deliveries`} />
        <StatTile label="Failed AI calls (24 h)" value={String(h.failedAiCalls24h)} />
        <HealthTile health={h} />
      </div>

      <div className="viz-grid">
        <ChartCard title="Tickets by tenant" loading={load.refreshing} table={{ columns: ['Tenant', 'Tickets'], rows: top((x) => x.tickets).map((r) => [r.label, r.value]) }}>
          <BarList name="Tickets by tenant" rows={top((x) => x.tickets)} />
        </ChartCard>
        <ChartCard title="AI token usage by tenant" sub="Last 30 days" loading={load.refreshing} table={{ columns: ['Tenant', 'Tokens'], rows: top((x) => x.aiTokens30d).map((r) => [r.label, r.value]) }}>
          <BarList name="AI tokens by tenant" fmt={compact} rows={top((x) => x.aiTokens30d)} empty="No AI usage yet" />
        </ChartCard>
        <ChartCard title="Storage by tenant" loading={load.refreshing} table={{ columns: ['Tenant', 'Storage'], rows: top((x) => x.storageBytes).map((r) => [r.label, bytes(r.value)]) }}>
          <BarList name="Storage by tenant" fmt={bytes} rows={top((x) => x.storageBytes)} empty="No attachments stored yet" />
        </ChartCard>
      </div>

      <section className="viz viz-card" style={{ marginTop: 16 }} aria-label="Tenants">
        <h2>Tenants</h2>
        <DataTable columns={['Tenant', 'Plan', 'Users', 'Tickets', 'AI tokens (30 d)', 'Storage', 'Status', 'Created']}
          rows={d.tenants.map((x) => [x.name, x.plan ?? '—', x.users, x.tickets, compact(x.aiTokens30d), bytes(x.storageBytes), x.status, fmtDate(x.createdAt)])} />
        <div className="muted" style={{ marginTop: 8 }}>Manage tenants under <Link href="/super-admin/tenants">Tenants</Link>.</div>
      </section>
    </>
  );
}

/** Same shape as StatTile, but the value is a status badge: icon and words, never colour alone. */
function HealthTile({ health: h }: { health: Platform['health'] }) {
  const ok = h.status === 'ok';
  return (
    <div className="viz viz-tile">
      <div className="l">System health</div>
      <div className="v" style={{ display: 'flex', alignItems: 'center', minHeight: 32 }}>
        <span className={`badge ${ok ? 'ok' : 'warn'}`} style={{ fontSize: 13, padding: '5px 10px' }}>
          {ok ? <CheckCircle2 size={14} aria-hidden /> : <AlertTriangle size={14} aria-hidden />}{ok ? 'Healthy' : 'Needs attention'}
        </span>
      </div>
      <div className="d">DB {h.dbLatencyMs} ms · up {uptime(h.uptimeSeconds)} · {h.memoryMb} MB</div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <>
      <PageHead title={TITLE} sub={SUB} />
      <div role="status" aria-busy="true" aria-label="Loading the platform overview"><span className="sr-only">Loading</span></div>
      <div className="viz-tiles" aria-hidden>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="viz viz-tile"><Skeleton h={12} w="55%" /><Skeleton h={26} w="40%" style={{ margin: '8px 0' }} /><Skeleton h={12} w="70%" /></div>
        ))}
      </div>
      <div className="viz-grid" aria-hidden>
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="viz viz-card"><Skeleton h={16} w="45%" /><div style={{ display: 'grid', gap: 10, marginTop: 14 }}>{Array.from({ length: 4 }, (_, j) => <Skeleton key={j} h={18} w={`${90 - j * 18}%`} />)}</div></div>
        ))}
      </div>
    </>
  );
}
