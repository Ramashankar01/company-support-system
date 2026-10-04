import type { Session } from '@/lib/api';

type Can = (permission: string) => boolean;
interface Rule { prefix: string; exact?: boolean; test(can: Can, s: Session): boolean }

/**
 * Which pages each permission opens. The menu already hides what you cannot use; this is the second half: typing a URL you have no
 * access to shows a clear "no access" screen instead of a page full of raw API errors. The API enforces every permission regardless.
 */
const RULES: Rule[] = [
  { prefix: '/super-admin', test: (can, s) => s.user.isPlatformAdmin || can('tenants.view') },
  { prefix: '/admin/users', test: (can) => can('users.view') },
  { prefix: '/admin/roles', test: (can) => can('roles.view') },
  { prefix: '/admin/departments', test: (can) => can('departments.view') },
  { prefix: '/admin/hierarchy', test: (can) => can('hierarchy.view') },
  { prefix: '/admin/ticket-settings', test: (can) => can('ticketconfig.manage') },
  { prefix: '/admin/automation', test: (can) => can('sla.manage') || can('routing.manage') || can('settings.manage') },
  { prefix: '/admin/ai', test: (can) => can('ai.manage') },
  { prefix: '/admin/kb', test: (can) => can('kb.manage') },
  { prefix: '/admin/notifications', test: (can) => can('notifications.manage') },
  { prefix: '/admin/analytics', test: (can) => can('reports.view') },
  { prefix: '/admin/login-history', test: (can) => can('audit.view') },
  { prefix: '/admin/settings', test: (can) => can('settings.manage') },
  { prefix: '/admin', exact: true, test: (can, s) => !!s.tenant && (can('users.view') || can('settings.view') || can('reports.view') || can('roles.view')) },
  { prefix: '/customer/tickets/new', test: (can) => can('tickets.create') },
  { prefix: '/customer', test: (can) => can('tickets.view_own') }, // the customer portal; staff use /agent
  { prefix: '/agent/tickets/new', test: (can) => can('tickets.create') && can('tickets.view_all') },
  { prefix: '/agent', test: (can) => can('tickets.view_all') },
  { prefix: '/manager', test: (can) => can('reports.view') },
  { prefix: '/kb', test: (can) => can('kb.read') },
  { prefix: '/notifications', test: (_can, s) => !!s.tenant },
];

/** Where a person lands when their role has no landing page of its own (or an unusable one). Derived from what they may do. */
export function defaultLanding(s: Pick<Session, 'user' | 'tenant' | 'permissions'>): string {
  const has = (p: string) => s.permissions.includes(p);
  if (s.user.isPlatformAdmin) return '/super-admin';
  if (has('tickets.view_all')) return '/agent';
  if (has('tickets.view_own')) return '/customer';
  if (s.tenant && (has('users.view') || has('settings.view') || has('reports.view') || has('roles.view'))) return '/admin';
  return '/security';
}

export function canAccess(path: string, can: Can, session: Session): boolean {
  if (path === session.redirectTo) return true; // a role's own landing page is always open to it
  const matches = RULES.filter((r) => (r.exact ? path === r.prefix : path === r.prefix || path.startsWith(`${r.prefix}/`)));
  if (matches.length === 0) return true; // /security and landing placeholders are open to any signed-in user
  const rule = matches.reduce((a, b) => (b.prefix.length > a.prefix.length ? b : a));
  return rule.test(can, session);
}
