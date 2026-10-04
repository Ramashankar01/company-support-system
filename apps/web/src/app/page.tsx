'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/components/auth';
import { Spinner } from '@/components/ui';

export default function Home() {
  const { status, session } = useAuth();
  const router = useRouter();
  useEffect(() => {
    if (status === 'authed' && session) router.replace(session.redirectTo); // always an in-app page other than "/" (see lib/api.ts)
    else if (status === 'anon') router.replace('/login');
  }, [status, session, router]);
  return <div className="splash" role="status"><Spinner size={24} /><span>Loading</span></div>;
}
