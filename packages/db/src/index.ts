export { createPrismaStore } from './prismaStore';
export { scopedClient, TENANT_MODELS } from './tenantScope';

import type { DataStore } from '@cs/core';
import { createPrismaStore } from './prismaStore';

/**
 * Single place the app picks its storage adapter. To add another backend (DynamoDB, Mongo, ...),
 * implement DataStore in a new file and branch on DATABASE_PROVIDER here.
 */
export function createDataStore(env: Record<string, string | undefined> = process.env): DataStore {
  const provider = env.DATABASE_PROVIDER ?? 'sqlite';
  if (['sqlite', 'postgresql', 'mysql'].includes(provider)) return createPrismaStore(env.DATABASE_URL);
  throw new Error(`Unsupported DATABASE_PROVIDER "${provider}"`);
}
