import { PERMISSION_CODES } from '@cs/shared';
import { checkPasswordPolicy, hashPassword } from './auth/service';
import { badRequest, conflict } from './errors';
import { newId } from './crypto';
import type { DataStore } from './ports';
import { seedNotificationStarter } from './notifications';

export const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

/** Capabilities that make sense inside a tenant (everything except platform-level ones). */
export const TENANT_LEVEL_PERMISSIONS = PERMISSION_CODES.filter((c) => !c.startsWith('tenants.'));

export interface ProvisionInput {
  slug: string; name: string; planCode?: string;
  admin: { email: string; name: string; password: string };
  /** Name/landing of the bootstrap admin role. Only a starting point: tenant admins can rename or replace it. */
  adminRole?: { name?: string; landingPath?: string };
  createdBy?: string | null;
}

/** Onboards a new company with zero code changes: tenant + settings + a bootstrap admin role and user. */
export async function provisionTenant(store: DataStore, input: ProvisionInput) {
  const slug = input.slug.trim().toLowerCase();
  if (!SLUG_RE.test(slug)) throw badRequest('slug must be 3-40 chars: lowercase letters, digits, hyphens');
  const pwErr = checkPasswordPolicy(input.admin.password);
  if (pwErr) throw badRequest(pwErr);
  if (await store.platform.tenants.getBySlug(slug)) throw conflict('Tenant slug already exists');

  const plan = input.planCode ? await store.platform.plans.getByCode(input.planCode) : null;
  if (input.planCode && !plan) throw badRequest(`Unknown plan "${input.planCode}"`);

  const tenant = await store.platform.tenants.create({ id: newId(), slug, name: input.name.trim(), planId: plan?.id ?? null, createdBy: input.createdBy });
  await store.platform.tenants.upsertSettings(tenant.id, {}, input.createdBy);
  const repos = store.forTenant(tenant.id);
  const role = await repos.roles.create({
    id: newId(), name: input.adminRole?.name ?? 'Administrator', landingPath: input.adminRole?.landingPath ?? '/admin',
    description: 'Bootstrap role created at onboarding', permissionCodes: [...TENANT_LEVEL_PERMISSIONS], createdBy: input.createdBy,
  });
  const admin = await repos.users.create({
    id: newId(), email: input.admin.email.trim().toLowerCase(), name: input.admin.name, passwordHash: await hashPassword(input.admin.password),
    roleIds: [role.id], createdBy: input.createdBy,
  });
  await seedTicketStarter(store, tenant.id, input.createdBy);
  await seedNotificationStarter(store, tenant.id);
  return { tenant, role, adminUserId: admin.id };
}

/**
 * Starter ticket workflow so a new tenant can take tickets immediately. It is ordinary data: tenant admins can
 * rename, reorder, delete or replace every row. Skips tables that already have rows.
 */
export async function seedTicketStarter(store: DataStore, tenantId: string, createdBy?: string | null) {
  void createdBy;
  const cfg = store.forTenant(tenantId).ticketConfig;
  if ((await cfg.statuses.list()).length === 0) {
    const rows: [string, string, boolean][] = [['Open', 'open', true], ['In Progress', 'open', false], ['Waiting on Customer', 'waiting', false], ['Resolved', 'resolved', false], ['Closed', 'closed', false]];
    for (const [i, [name, kind, isDefault]] of rows.entries()) await cfg.statuses.create({ id: newId(), name, kind, position: i + 1, isDefault });
  }
  if ((await cfg.priorities.list()).length === 0) {
    for (const [i, name] of ['Low', 'Medium', 'High', 'Critical'].entries()) await cfg.priorities.create({ id: newId(), name, position: i + 1, isDefault: name === 'Medium' });
  }
}
