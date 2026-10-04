'use client';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/components/auth';
import { Welcome } from '@/components/welcome';
import { NotFoundPanel } from '@/components/states';

// A tenant can configure any landing path for a role (/manager, /desk, ...). If that module does not exist yet, the person lands on a
// friendly start page. Any other address that matches no screen is simply "not found".
export default function CatchAll() {
  const path = usePathname();
  const { session } = useAuth();
  if (session && path === session.redirectTo) return <Welcome pending={path} />;
  return <NotFoundPanel />;
}
