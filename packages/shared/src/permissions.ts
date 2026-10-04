/**
 * Platform capability catalog. These are the *features* the platform can guard,
 * not roles. Roles are tenant data that bundle these codes. The catalog is synced
 * into the Permission table by the seed so the admin UI can render the builder.
 */
export const PERMISSION_CATALOG = [
  { code: 'tenants.manage', group: 'Platform', description: 'Create, suspend and archive tenants' },
  { code: 'tenants.view', group: 'Platform', description: 'View all tenants' },
  { code: 'settings.view', group: 'Configuration', description: 'View tenant settings' },
  { code: 'settings.manage', group: 'Configuration', description: 'Change tenant settings' },
  { code: 'users.view', group: 'Users', description: 'View users' },
  { code: 'users.create', group: 'Users', description: 'Create users' },
  { code: 'users.edit', group: 'Users', description: 'Edit users' },
  { code: 'users.delete', group: 'Users', description: 'Disable/delete users' },
  { code: 'roles.view', group: 'Roles', description: 'View roles and permissions' },
  { code: 'roles.manage', group: 'Roles', description: 'Create/edit/delete roles' },
  { code: 'departments.view', group: 'Organization', description: 'View departments and members' },
  { code: 'departments.manage', group: 'Organization', description: 'Create/edit departments and manage members' },
  { code: 'hierarchy.view', group: 'Organization', description: 'View hierarchy levels' },
  { code: 'hierarchy.manage', group: 'Organization', description: 'Create/edit/reorder hierarchy levels' },
  { code: 'tickets.create', group: 'Tickets', description: 'Create tickets' },
  { code: 'tickets.view_own', group: 'Tickets', description: 'View and reply to own tickets' },
  { code: 'tickets.view_all', group: 'Tickets', description: 'View all tickets in the organization' },
  { code: 'tickets.reply', group: 'Tickets', description: 'Reply publicly on any ticket' },
  { code: 'tickets.note', group: 'Tickets', description: 'Add internal notes and see them' },
  { code: 'tickets.assign', group: 'Tickets', description: 'Assign and reassign tickets' },
  { code: 'tickets.edit', group: 'Tickets', description: 'Change status, priority, category, department' },
  { code: 'tickets.escalate', group: 'Tickets', description: 'Escalate tickets to the next hierarchy level' },
  { code: 'sla.manage', group: 'Automation', description: 'Manage SLA policies' },
  { code: 'routing.manage', group: 'Automation', description: 'Manage routing rules' },
  { code: 'ai.use', group: 'AI', description: 'View AI analysis and generate suggested replies' },
  { code: 'ai.manage', group: 'AI', description: 'Configure the AI provider, model and features' },
  { code: 'ticketconfig.manage', group: 'Tickets', description: 'Configure statuses, priorities, categories and form fields' },
  { code: 'apikeys.manage', group: 'Integrations', description: 'Manage API keys' },
  { code: 'webhooks.manage', group: 'Integrations', description: 'Manage webhooks' },
  { code: 'kb.read', group: 'Knowledge base', description: 'Read published public articles and search them' },
  { code: 'kb.read_internal', group: 'Knowledge base', description: 'Also read staff-only (internal) articles' },
  { code: 'kb.ask', group: 'Knowledge base', description: 'Ask the AI assistant questions answered from the knowledge base' },
  { code: 'kb.manage', group: 'Knowledge base', description: 'Create, edit, publish and archive articles and categories' },
  { code: 'notifications.manage', group: 'Notifications', description: 'Configure notification rules and templates' },
  { code: 'reports.view', group: 'Reports', description: 'View organization dashboards and reports' },
  { code: 'audit.view', group: 'Security', description: 'View audit logs' },
] as const;

export type PermissionCode = (typeof PERMISSION_CATALOG)[number]['code'];
export const PERMISSION_CODES = PERMISSION_CATALOG.map((p) => p.code) as PermissionCode[];
