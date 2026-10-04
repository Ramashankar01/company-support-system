import { describe, expect, it } from 'vitest';
import { DEFAULT_TEMPLATES, renderTemplate, unknownVariables } from '../src/notifications';
import { NOTIFICATION_EVENT_IDS, TEMPLATE_VARIABLES } from '@cs/shared';

describe('template rendering', () => {
  const vars = { 'ticket.id': '42', 'ticket.subject': 'Broken printer', 'customer.name': 'Alex' };

  it('substitutes whitelisted variables, tolerating spaces and case', () => {
    expect(renderTemplate('Hi {{customer.name}}: #{{ ticket.id }} {{TICKET.SUBJECT}}', vars)).toBe('Hi Alex: #42 Broken printer');
  });

  it('renders unknown or unsafe expressions as empty text instead of evaluating anything', () => {
    expect(renderTemplate('[{{secret.password}}]', { 'secret.password': 'hunter2' })).toBe('[]');
    expect(renderTemplate('[{{constructor.constructor}}]', vars)).toBe('[]');
    expect(renderTemplate('[{{__proto__}}] [{{ticket.id.length}}]', vars)).toBe('[] []');
    expect(renderTemplate('${process.env.JWT_SECRET} {{ticket.id}}', vars)).toBe('${process.env.JWT_SECRET} 42'); // not a template syntax: left as plain text
  });

  it('strips control characters and caps long values', () => {
    expect(renderTemplate('{{ticket.subject}}', { 'ticket.subject': 'a\u0000b\nc\u0007d' })).toBe('a b c d');
    expect(renderTemplate('{{ticket.subject}}', { 'ticket.subject': 'x'.repeat(1000) })).toHaveLength(300);
  });

  it('lists unknown variables so admins can fix typos', () => {
    expect(unknownVariables('{{ticket.id}} {{ticket.idd}} {{Foo.Bar}} {{ticket.idd}}')).toEqual(['ticket.idd', 'foo.bar']);
    expect(unknownVariables('no variables here')).toEqual([]);
  });

  it('ships a valid default template for every notifiable event, using only supported variables', () => {
    for (const e of NOTIFICATION_EVENT_IDS) {
      const t = DEFAULT_TEMPLATES[e];
      expect(t, e).toBeDefined();
      expect(unknownVariables(`${t.title} ${t.body}`), e).toEqual([]);
    }
    expect(TEMPLATE_VARIABLES).toContain('ticket.id'); // the variable named in the product spec
  });
});
