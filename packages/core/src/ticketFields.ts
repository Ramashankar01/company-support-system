import { badRequest } from './errors';
import type { CategoryRecord, FieldRecord } from './ports';

/** Category plus its ancestors (a field attached to a parent category applies to its children). */
export function categoryChain(categoryId: string | null | undefined, categories: CategoryRecord[]): string[] {
  const byId = new Map(categories.map((c) => [c.id, c]));
  const chain: string[] = [];
  for (let cur = categoryId ? byId.get(categoryId) : undefined; cur && !chain.includes(cur.id); cur = cur.parentId ? byId.get(cur.parentId) : undefined) chain.push(cur.id);
  return chain;
}

export function applicableFields(fields: FieldRecord[], categoryId: string | null | undefined, departmentId: string | null | undefined, categories: CategoryRecord[]): FieldRecord[] {
  const chain = categoryChain(categoryId, categories);
  return fields
    .filter((f) => f.active && (!f.categoryId || chain.includes(f.categoryId)) && (!f.departmentId || f.departmentId === departmentId))
    .sort((a, b) => a.position - b.position);
}

export interface FieldLookups { userExists(id: string): Promise<boolean>; departmentExists(id: string): Promise<boolean> }

/**
 * Validates submitted custom-field values against the tenant's configured fields. Unknown keys are rejected,
 * required fields enforced, and every value is checked against its type and options. Returns the cleaned map.
 */
export async function validateFieldValues(fields: FieldRecord[], input: Record<string, unknown>, lookups: FieldLookups): Promise<Record<string, unknown>> {
  const errors: { path: string; message: string }[] = [];
  const out: Record<string, unknown> = {};
  const known = new Set(fields.map((f) => f.key));
  for (const k of Object.keys(input)) if (!known.has(k)) errors.push({ path: k, message: 'Unknown field' });

  for (const f of fields) {
    const v = input[f.key];
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (f.required) errors.push({ path: f.key, message: `${f.label} is required` });
      continue;
    }
    const bad = (m: string) => errors.push({ path: f.key, message: m });
    switch (f.type) {
      case 'text': case 'textarea':
        if (typeof v !== 'string') bad('Must be text'); else if (v.length > (f.type === 'text' ? 500 : 5000)) bad('Too long'); else out[f.key] = v;
        break;
      case 'number':
        if (typeof v !== 'number' || !Number.isFinite(v)) bad('Must be a number'); else out[f.key] = v;
        break;
      case 'dropdown': case 'radio':
        if (typeof v !== 'string' || !f.options.includes(v)) bad('Not an allowed option'); else out[f.key] = v;
        break;
      case 'multiselect':
        if (!Array.isArray(v) || !v.every((x) => typeof x === 'string' && f.options.includes(x))) bad('Contains a value that is not an allowed option'); else out[f.key] = [...new Set(v as string[])];
        break;
      case 'checkbox':
        if (typeof v !== 'boolean') bad('Must be true or false'); else out[f.key] = v;
        break;
      case 'date':
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(Date.parse(v))) bad('Must be a date (YYYY-MM-DD)'); else out[f.key] = v;
        break;
      case 'datetime':
        if (typeof v !== 'string' || Number.isNaN(Date.parse(v))) bad('Must be a date and time'); else out[f.key] = new Date(v).toISOString();
        break;
      case 'user':
        if (typeof v !== 'string' || !(await lookups.userExists(v))) bad('Unknown user'); else out[f.key] = v;
        break;
      case 'department':
        if (typeof v !== 'string' || !(await lookups.departmentExists(v))) bad('Unknown department'); else out[f.key] = v;
        break;
      default: bad('Unsupported field type');
    }
  }
  if (errors.length) throw badRequest('Invalid field values', errors);
  return out;
}
