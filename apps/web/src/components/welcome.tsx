'use client';
import Link from 'next/link';
import { Hourglass, KeyRound } from 'lucide-react';
import { useAuth } from '@/components/auth';
import { buildNav } from '@/components/shell';
import { EmptyState, PageHead } from '@/components/ui';

/**
 * Start page for someone whose home has no dashboard of its own: a role whose configured landing path has no screens yet, or a person
 * who may open the admin area without being allowed its reports. It lists what they can actually open, so it is never a dead end.
 */
export function Welcome({ pending }: { pending?: string }) {
  const { session, can } = useAuth();
  if (!session) return null;
  const groups = buildNav(session, can).map((g) => ({ ...g, items: g.items.filter((i) => i.href !== pending) })).filter((g) => g.items.length);
  const items = [...groups.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label ?? 'Start' })))];
  return (
    <>
      <PageHead title={`Welcome, ${session.user.name.split(' ')[0]}`} sub={session.tenant ? session.tenant.name : 'Platform administration'} />
      {pending && <p className="muted" style={{ marginTop: -8, marginBottom: 16 }}><Hourglass size={14} aria-hidden style={{ verticalAlign: '-2px' }} /> Your role’s start page ({pending}) does not have its own screens yet. These are the places you can open.</p>}
      {items.length === 0
        ? <div className="card narrow-col"><EmptyState title="Nothing is available to your role yet" action={<Link className="btn" href="/security"><KeyRound size={16} aria-hidden />Account security</Link>}>Ask an administrator of your organisation to give you a role with access to something.</EmptyState></div>
        : <ul className="tilegrid" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
            {items.map((i) => (
              <li key={i.href}><Link href={i.href} className="tile-link"><h2 className="row" style={{ gap: 10, flexWrap: 'nowrap' }}><i.icon size={18} aria-hidden />{i.label}</h2><p>{i.group}</p></Link></li>
            ))}
          </ul>}
    </>
  );
}
