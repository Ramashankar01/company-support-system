import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TENANT_MODELS } from '../src/tenantScope';

/**
 * Guard against the classic multi-tenant mistake: adding a table with a tenantId column and forgetting to put it behind the
 * tenant-scoping layer. Every model that has a tenantId must either be scoped, or be on the reviewed allow-list below with a reason.
 */
const schema = readFileSync(resolve(__dirname, '../prisma/schema.prisma'), 'utf8');
const models = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map((m) => ({ name: m[1], body: m[2] }));
const withTenantId = models.filter((m) => /^\s+tenantId\s/m.test(m.body)).map((m) => m.name);

/** Deliberately NOT behind the scoped client. Each is only reachable through platform repositories that take the tenant from authenticated context. */
const PLATFORM_LEVEL: Record<string, string> = {
  TenantSettings: 'read/written only via platform.tenants.* using the caller\'s own tenant id',
  RefreshSession: 'authentication internals, looked up by token hash; never exposed through an API listing across users',
};

describe('tenant isolation coverage', () => {
  it('finds the tenant-owned tables in the schema', () => {
    expect(withTenantId.length).toBeGreaterThan(25);
    expect(withTenantId).toContain('Ticket');
  });

  it('puts every model with a tenantId behind the tenant-scoped client, or explains why not', () => {
    const unclassified = withTenantId.filter((m) => !TENANT_MODELS.has(m) && !(m in PLATFORM_LEVEL));
    expect(unclassified, `Add these to TENANT_MODELS (packages/db/src/tenantScope.ts) or to PLATFORM_LEVEL here with a reason: ${unclassified.join(', ')}`).toEqual([]);
  });

  it('only lists models that exist (no stale or misspelled names that would silently skip scoping)', () => {
    const all = new Set(models.map((m) => m.name));
    const missing = [...TENANT_MODELS].filter((m) => !all.has(m));
    expect(missing).toEqual([]);
  });

  it('only scopes models that actually have a tenantId column (a filter on a missing column would break every query)', () => {
    const noColumn = [...TENANT_MODELS].filter((m) => !withTenantId.includes(m));
    expect(noColumn).toEqual([]);
  });

  it('keeps the allow-list honest', () => {
    for (const name of Object.keys(PLATFORM_LEVEL)) {
      expect(withTenantId, `${name} no longer has a tenantId; remove it from the allow-list`).toContain(name);
      expect(TENANT_MODELS.has(name), `${name} is scoped now; remove it from the allow-list`).toBe(false);
    }
  });
});
