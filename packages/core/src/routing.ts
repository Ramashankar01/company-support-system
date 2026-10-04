import { z } from 'zod';
import type { RoutingRuleRecord } from './ports';

/** All conditions in a rule must hold (AND). Rules are tried in order; the first match wins. */
export const conditionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('category'), ids: z.array(z.string().uuid()).min(1).max(50) }),
  z.object({ type: z.literal('department'), ids: z.array(z.string().uuid()).min(1).max(50) }),
  z.object({ type: z.literal('priority'), ids: z.array(z.string().uuid()).min(1).max(50) }),
  z.object({ type: z.literal('keywords'), words: z.array(z.string().trim().min(1).max(60)).min(1).max(50) }),
  z.object({ type: z.literal('field'), key: z.string().min(1).max(40), value: z.union([z.string().max(200), z.number(), z.boolean()]) }),
]);
export type RoutingCondition = z.infer<typeof conditionSchema>;

export const actionsSchema = z.object({
  departmentId: z.string().uuid().nullish(),
  levelId: z.string().uuid().nullish(),
  priorityId: z.string().uuid().nullish(),
  assigneeId: z.string().uuid().nullish(),
  /** Pick the active member (of the resulting department/level) with the fewest open tickets. */
  assignStrategy: z.enum(['least_loaded']).nullish(),
}).refine((a) => Object.values(a).some((v) => v), 'a rule needs at least one action');
export type RoutingActions = z.infer<typeof actionsSchema>;

export interface RoutingContext {
  subject: string; description: string; priorityId: string; departmentId: string | null;
  categoryId: string | null; categoryChain: string[]; fieldValues: Record<string, unknown>;
}

function matches(c: RoutingCondition, ctx: RoutingContext): boolean {
  switch (c.type) {
    case 'category': return c.ids.some((id) => ctx.categoryChain.includes(id));
    case 'department': return !!ctx.departmentId && c.ids.includes(ctx.departmentId);
    case 'priority': return c.ids.includes(ctx.priorityId);
    case 'keywords': {
      const text = `${ctx.subject}\n${ctx.description}`.toLowerCase();
      return c.words.some((w) => text.includes(w.toLowerCase()));
    }
    case 'field': {
      const v = ctx.fieldValues[c.key];
      return Array.isArray(v) ? v.includes(c.value) : v === c.value;
    }
  }
}

/** Returns the first active matching rule (by position), or null. Malformed stored rules are skipped, never thrown. */
export function evaluateRules(rules: RoutingRuleRecord[], ctx: RoutingContext): { rule: RoutingRuleRecord; actions: RoutingActions } | null {
  for (const rule of [...rules].filter((r) => r.active).sort((a, b) => a.position - b.position)) {
    const conds = z.array(conditionSchema).safeParse(rule.conditions);
    const actions = actionsSchema.safeParse(rule.actions);
    if (!conds.success || !actions.success) continue;
    if (conds.data.every((c) => matches(c, ctx))) return { rule, actions: actions.data };
  }
  return null;
}
