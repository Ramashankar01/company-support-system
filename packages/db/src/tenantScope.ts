import type { PrismaClient } from '@prisma/client';

/** Models whose rows belong to exactly one tenant. Every query on them is forced to the bound tenant. */
export const TENANT_MODELS = new Set(['User', 'Role', 'ApiKey', 'Webhook', 'WebhookDelivery', 'AuditLog', 'Department', 'HierarchyLevel', 'DepartmentMember',
  'TicketStatus', 'TicketPriority', 'TicketCategory', 'TicketField', 'Ticket', 'TicketMessage', 'TicketAttachment',
  'SlaPolicy', 'RoutingRule', 'TicketEscalation',
  'AiConfig', 'AiUsage', 'TicketAiAnalysis', 'TicketRating',
  'KbCategory', 'KbArticle', 'KbArticleVersion', 'KbChunk',
  'Notification', 'NotificationTemplate', 'NotificationRule', 'LoginHistory']);

const WHERE_OPS = new Set([
  'findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany',
  'update', 'updateMany', 'delete', 'deleteMany', 'count', 'aggregate', 'groupBy',
]);

/**
 * Returns a Prisma client bound to a tenant. Because SQLite has no row-level security, isolation is enforced here:
 * reads/updates/deletes get `tenantId` AND-ed into `where`; creates get it stamped into `data`, overriding anything
 * the caller passed. The tenantId comes from authenticated context, never from request input.
 * (On PostgreSQL, add RLS policies as defense in depth - see docs/multi-tenancy.md.)
 */
export function scopedClient(prisma: PrismaClient, tenantId: string): PrismaClient {
  if (!tenantId) throw new Error('scopedClient requires a tenantId');
  return prisma.$extends({
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }: any) {
          if (!TENANT_MODELS.has(model)) return query(args);
          const a = { ...(args ?? {}) };
          if (WHERE_OPS.has(operation)) {
            a.where = { AND: [a.where ?? {}, { tenantId }] };
            // findUnique needs a unique-shaped where; AND wrappers are accepted by extendedWhereUnique only for top-level
            // fields, so flatten for unique lookups.
            if (operation.startsWith('findUnique') || operation === 'update' || operation === 'delete') {
              a.where = { ...(args?.where ?? {}), tenantId };
            }
          } else if (operation === 'create') {
            a.data = { ...a.data, tenantId };
          } else if (operation === 'createMany') {
            const rows = Array.isArray(a.data) ? a.data : [a.data];
            a.data = rows.map((r: object) => ({ ...r, tenantId }));
          } else if (operation === 'upsert' || operation === 'createManyAndReturn') {
            throw new Error(`Operation ${operation} is not allowed on tenant-scoped models`);
          }
          return query(a);
        },
      },
    },
  }) as unknown as PrismaClient;
}
