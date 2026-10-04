'use client';
import { useAuth } from '@/components/auth';
import { TenantDashboard } from '@/components/tenant-dashboard';
import { Welcome } from '@/components/welcome';

export default function AdminHome() {
  const { can, session } = useAuth();
  return can('reports.view') ? <TenantDashboard title="Dashboard" subtitle={session?.tenant?.name} /> : <Welcome />;
}
