'use client';
import { useAuth } from '@/components/auth';
import { TenantDashboard } from '@/components/tenant-dashboard';
import { Welcome } from '@/components/welcome';

// Managers use the same reporting view; the department filter narrows it to their area.
export default function ManagerHome() {
  const { can, session } = useAuth();
  return can('reports.view') ? <TenantDashboard title="Manager dashboard" subtitle={session?.tenant?.name} /> : <Welcome pending="/manager" />;
}
