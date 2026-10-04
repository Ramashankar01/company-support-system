'use client';
import { useEffect, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth';
import { Shell } from '@/components/shell';
import { AccessDenied } from '@/components/states';
import { Spinner } from '@/components/ui';
import { canAccess } from '@/lib/access';

export default function AppLayout({ children }: { children: ReactNode }) {
  const { status, session, can, expired } = useAuth();
  const router = useRouter();
  const path = usePathname();

  // Not signed in (or the session ended): go to the sign-in page and come back here afterwards.
  useEffect(() => {
    if (status !== 'anon') return;
    const next = path && path !== '/' ? `?next=${encodeURIComponent(path)}${expired ? '&expired=1' : ''}` : expired ? '?expired=1' : '';
    router.replace(`/login${next}`);
  }, [status, router, path, expired]);

  if (status !== 'authed' || !session) return <div className="splash" role="status"><Spinner size={24} /><span>Loading</span></div>;
  return <Shell>{canAccess(path, can, session) ? children : <AccessDenied />}</Shell>;
}
