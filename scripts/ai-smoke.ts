/**
 * Live check of the configured AI provider: npm run ai:smoke
 * Uses a throwaway database and a synthetic ticket, calls the real provider with GROQ_API_KEY / GROQ_MODEL
 * from the repo .env, and prints the results. The key itself is never printed.
 */
try { process.loadEnvFile('.env'); } catch { /* rely on the environment */ }

import { trustSystemCertificates } from '../packages/core/src/tls';
import { auth, login, makeEnv, makeTenant, PASSWORD } from '../apps/api/test/helpers';

if (!process.env.GROQ_API_KEY) { console.error('GROQ_API_KEY is not set'); process.exit(1); }

trustSystemCertificates();

async function main() {
const env = await makeEnv({ env: { GROQ_API_KEY: process.env.GROQ_API_KEY as string, GROQ_MODEL: process.env.GROQ_MODEL ?? 'openai/gpt-oss-20b' } });
type M = 'GET' | 'POST' | 'PUT';
const call = async (token: string, method: M, url: string, payload?: object) => {
  const r = await env.app.inject({ method, url, headers: auth(token), payload });
  return { status: r.statusCode, body: r.json() };
};

try {
  const t = await makeTenant(env, 'smoke');
  const mkUser = async (email: string, role: string, permissions: string[]) => {
    const r = (await call(t.token, 'POST', '/api/v1/admin/roles', { name: role, permissions })).body.data;
    await call(t.token, 'POST', '/api/v1/admin/users', { email, name: role, password: PASSWORD, roleIds: [r.id] });
    return (await login(env, email, 'smoke')).token;
  };
  const customer = await mkUser('c@smoke.test', 'Customer', ['tickets.create', 'tickets.view_own']);
  const agent = await mkUser('a@smoke.test', 'Agent', ['tickets.view_all', 'tickets.reply', 'ai.use']);

  const cat = (await call(t.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Payments' })).body.data;
  await call(t.token, 'POST', '/api/v1/admin/ticket-categories', { name: 'Delivery' });
  const dept = (await call(t.token, 'POST', '/api/v1/admin/departments', { name: 'Billing', code: 'BILL' })).body.data;
  await call(t.token, 'POST', '/api/v1/admin/departments', { name: 'Logistics', code: 'LOG' });

  const cfg = await call(t.token, 'PUT', '/api/v1/admin/ai', { enabled: true, provider: 'groq' });
  console.log(`AI config: provider=${cfg.body.data.provider} usingPlatformKey=${cfg.body.data.usingPlatformKey} model=${cfg.body.data.platformDefaultModel}`);

  const test = await call(t.token, 'POST', '/api/v1/admin/ai/test');
  console.log('connection test:', test.status, JSON.stringify(test.body.data ?? test.body.error));

  const ticket = (await call(customer, 'POST', '/api/v1/tickets', {
    subject: 'Charged twice and nobody answers',
    description: 'I was charged twice for order 8841 and I have written three times already. This is unacceptable, I want my money back today or I will dispute it with my bank.',
  })).body.data;
  await call(agent, 'POST', `/api/v1/tickets/${ticket.id}/messages`, { body: 'Hello, we are looking into your payment.' });
  await call(customer, 'POST', `/api/v1/tickets/${ticket.id}/messages`, { body: 'Two days and still nothing. Absolutely terrible service.' });

  const a = await call(agent, 'POST', `/api/v1/tickets/${ticket.id}/ai/analyze`);
  if (a.status !== 200) { console.error('analyze failed:', a.status, JSON.stringify(a.body)); process.exitCode = 1; }
  else {
    const d = a.body.data;
    console.log('\nANALYSIS');
    console.log(`  sentiment: ${d.sentiment} (${d.sentimentScore.toFixed(2)}), trend: [${d.sentimentTrend.map((x: number) => x.toFixed(2)).join(', ')}]`);
    console.log(`  emotion: ${d.emotion} | intent: ${d.intent} | urgency: ${d.urgency} | frustration: ${d.frustration}`);
    console.log(`  summary: ${d.summary}`);
    console.log(`  suggested category: ${d.suggestions.categoryId === cat.id ? 'Payments' : d.suggestions.categoryId ?? '-'} | department: ${d.suggestions.departmentId === dept.id ? 'Billing' : d.suggestions.departmentId ?? '-'}`);
    console.log(`  escalation risk: ${d.riskScore}/100  <-  ${d.riskFactors.slice(0, 4).map((f: { name: string; contribution: number }) => `${f.name} (+${f.contribution})`).join(', ')}`);
  }

  const r = await call(agent, 'POST', `/api/v1/tickets/${ticket.id}/ai/suggest-reply`);
  console.log('\nSUGGESTED REPLY', r.status === 200 ? `(model ${r.body.data.model})\n  ` + r.body.data.reply.replace(/\n/g, '\n  ') : `failed: ${JSON.stringify(r.body)}`);

  const usage = await call(t.token, 'GET', '/api/v1/admin/ai/usage');
  console.log('\nUSAGE', JSON.stringify(usage.body.data));
} finally {
  await env.close();
}
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
