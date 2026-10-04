'use client';
import Link from 'next/link';
import { Compass, ShieldAlert, TriangleAlert } from 'lucide-react';
import { useAuth } from '@/components/auth';
import { EmptyState, LinkButton } from '@/components/ui';
import { useEffect } from 'react';

/** Shown instead of a page the signed-in person has no permission to use. */
export function AccessDenied() {
  const { session } = useAuth();
  useEffect(() => { document.title = 'No access'; }, []);
  return (
    <div className="narrow-col" style={{ margin: '24px auto 0' }}>
      <div className="card"><EmptyState as="h1" icon={<ShieldAlert size={22} />} title="You don’t have access to this page"
        action={<LinkButton href={session?.redirectTo ?? '/'} variant="primary">Go to my home page</LinkButton>}>
        Your role does not include this area. If you think that is a mistake, ask an administrator of your organisation to change your role.
      </EmptyState></div>
    </div>
  );
}

export function NotFoundPanel() {
  const { session } = useAuth();
  useEffect(() => { document.title = 'Page not found'; }, []);
  return (
    <div className="narrow-col" style={{ margin: '24px auto 0' }}>
      <div className="card"><EmptyState as="h1" icon={<Compass size={22} />} title="Page not found"
        action={<LinkButton href={session?.redirectTo ?? '/'} variant="primary">Go to my home page</LinkButton>}>
        The address may be mistyped, or the page may have moved.
      </EmptyState></div>
    </div>
  );
}

/** Something broke while drawing a page. The menu stays usable; the person can retry or leave. */
export function ErrorPanel({ error, reset, full }: { error: Error & { digest?: string }; reset(): void; full?: boolean }) {
  useEffect(() => { console.error(error); document.title = 'Something went wrong'; }, [error]);
  const body = (
    <div className="card"><EmptyState as="h1" icon={<TriangleAlert size={22} />} title="Something went wrong"
      action={<div className="row" style={{ justifyContent: 'center' }}><button className="primary" onClick={reset}>Try again</button><Link className="btn" href="/">Go home</Link></div>}>
      This page failed to load. Your work elsewhere is safe. If it keeps happening, tell your administrator{error.digest ? ` (reference ${error.digest})` : ''}.
    </EmptyState></div>
  );
  return full ? <div className="center"><div style={{ width: '100%', maxWidth: 560 }}>{body}</div></div> : <div className="narrow-col" style={{ margin: '24px auto 0' }}>{body}</div>;
}
