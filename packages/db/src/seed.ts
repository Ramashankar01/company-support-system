/**
 * Demo/seed data ONLY. Nothing in the platform depends on these names; remove this file's output and the app still works.
 * Run: npm run db:seed   (env: SEED_ADMIN_PASSWORD overrides the demo passwords)
 */
import { newId, hashPassword, provisionTenant, loadConfig, seedTicketStarter, seedNotificationStarter, slaFor, AiService, KbService, TENANT_LEVEL_PERMISSIONS } from '@cs/core';
import { PERMISSION_CATALOG } from '@cs/shared';
import { createDataStore } from './index';

const store = createDataStore();
const password = process.env.SEED_ADMIN_PASSWORD ?? 'ChangeMe-12345';

async function main() {
  loadConfig();
  await store.platform.seed.syncPermissions(PERMISSION_CATALOG);
  for (const p of [
    { code: 'free', name: 'Free', limits: { users: 5, tickets: 100, aiRequests: 0, storageMb: 100 } },
    { code: 'starter', name: 'Starter', limits: { users: 25, tickets: 2000, aiRequests: 1000, storageMb: 2048 } },
    { code: 'enterprise', name: 'Enterprise', limits: { users: null, tickets: null, aiRequests: null, storageMb: null } },
  ]) await store.platform.seed.upsertPlan(p);

  if (!(await store.platform.auth.findPlatformAdmin('superadmin@platform.local'))) {
    // platform admin has no tenant: create through the user table directly
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });
    await prisma.user.create({
      data: { id: newId(), tenantId: null, email: 'superadmin@platform.local', name: 'Platform Admin', passwordHash: await hashPassword(password), isPlatformAdmin: true },
    });
    await prisma.$disconnect();
  }

  if (!(await store.platform.tenants.getBySlug('demo-retail'))) {
    const { tenant, role } = await provisionTenant(store, {
      slug: 'demo-retail', name: 'Demo Retail', planCode: 'starter',
      admin: { email: 'admin@demo-retail.local', name: 'Demo Admin', password },
    });
    const repos = store.forTenant(tenant.id);
    // Example roles for the demo tenant: plain data, editable in the UI.
    await repos.roles.create({ id: newId(), name: 'Customer', landingPath: '/customer', permissionCodes: [] });
    await repos.roles.create({ id: newId(), name: 'L1 Agent', landingPath: '/agent', permissionCodes: ['users.view'] });
    await repos.roles.create({ id: newId(), name: 'Manager', landingPath: '/manager', permissionCodes: ['users.view', 'roles.view', 'audit.view'] });
    void role;
  }

  // Idempotent top-ups for the demo tenant (also picks up permissions added in later phases).
  const demo = (await store.platform.tenants.getBySlug('demo-retail'))!;
  const repos = store.forTenant(demo.id);
  const adminRole = (await repos.roles.list()).find((r) => r.name === 'Administrator');
  if (adminRole) await repos.roles.update(adminRole.id, { permissionCodes: [...TENANT_LEVEL_PERMISSIONS] });
  // Ticketing demo: starter workflow, role permissions, a customer, an agent, and a sample dynamic form.
  await seedTicketStarter(store, demo.id);
  await seedNotificationStarter(store, demo.id);
  const roleByName = async (name: string) => (await repos.roles.list()).find((r) => r.name === name);
  const customerRole = await roleByName('Customer');
  const agentRole = await roleByName('L1 Agent');
  const managerRole = await roleByName('Manager');
  if (managerRole) await repos.roles.update(managerRole.id, { permissionCodes: ['users.view', 'roles.view', 'audit.view', 'departments.view', 'hierarchy.view', 'reports.view', 'tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.escalate', 'ai.use', 'kb.read', 'kb.read_internal', 'kb.ask'] });
  if (customerRole) await repos.roles.update(customerRole.id, { permissionCodes: ['tickets.create', 'tickets.view_own', 'kb.read', 'kb.ask'] });
  if (agentRole) await repos.roles.update(agentRole.id, { permissionCodes: ['users.view', 'departments.view', 'hierarchy.view', 'tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.escalate', 'ai.use', 'kb.read', 'kb.read_internal', 'kb.ask'] });
  for (const [email, name, role] of [['customer@demo-retail.local', 'Demo Customer', customerRole], ['agent@demo-retail.local', 'Demo Agent', agentRole]] as const) {
    if (role && !(await repos.users.findByEmail(email))) {
      await repos.users.create({ id: newId(), email, name, passwordHash: await hashPassword(password), roleIds: [role.id] });
    }
  }
  if ((await repos.ticketConfig.categories.list()).length === 0) {
    const hw = await repos.ticketConfig.categories.create({ id: newId(), name: 'Hardware', position: 1 });
    await repos.ticketConfig.categories.create({ id: newId(), name: 'Billing', position: 2 });
    await repos.ticketConfig.fields.create({ id: newId(), key: 'device', label: 'Device', type: 'dropdown', options: ['Laptop', 'Printer', 'POS terminal'], categoryId: hw.id, required: true, position: 1 });
    await repos.ticketConfig.fields.create({ id: newId(), key: 'store', label: 'Store / location', type: 'text', position: 2 });
  }
  // Automation demo (SLA policies + one routing rule). Ordinary data, editable in the UI.
  if ((await repos.ticketConfig.slaPolicies.list()).length === 0) {
    const prio = async (name: string) => (await repos.ticketConfig.priorities.list()).find((p) => p.name === name)?.id ?? null;
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'Default', firstResponseMinutes: 60, resolutionMinutes: 480, businessHoursOnly: true, position: 3 });
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'High priority', priorityId: await prio('High'), firstResponseMinutes: 30, resolutionMinutes: 240, position: 2 });
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'Critical', priorityId: await prio('Critical'), firstResponseMinutes: 15, resolutionMinutes: 120, position: 1 });
  }
  if ((await repos.ticketConfig.routingRules.list()).length === 0) {
    const billing = (await repos.departments.list()).find((d) => d.code === 'BILL');
    if (billing) {
      await repos.ticketConfig.routingRules.create({
        id: newId(), name: 'Billing keywords', position: 1,
        conditions: [{ type: 'keywords', words: ['payment', 'refund', 'invoice', 'charged'] }],
        actions: { departmentId: billing.id, assignStrategy: 'least_loaded' },
      });
    }
  }
  const demoSettings = await store.platform.tenants.getSettings(demo.id);
  if (!demoSettings || Object.keys((demoSettings.businessHours as object) ?? {}).length === 0) {
    const day = [{ start: '09:00', end: '18:00' }];
    await store.platform.tenants.upsertSettings(demo.id, { businessHours: { timezone: 'Asia/Kolkata', weekly: { mon: day, tue: day, wed: day, thu: day, fri: day, sat: [{ start: '09:00', end: '13:00' }] }, holidays: [] } });
  }
  if ((await repos.hierarchy.list()).length === 0) {
    // Example hierarchy for the demo only; tenants define their own levels in the UI.
    const l3 = await repos.hierarchy.create({ id: newId(), name: 'L3 Specialist', escalationTimeoutMinutes: 480 });
    const l2 = await repos.hierarchy.create({ id: newId(), name: 'L2 Technical', escalationTimeoutMinutes: 240, escalatesToId: l3.id });
    await repos.hierarchy.create({ id: newId(), name: 'L1 Support', escalationTimeoutMinutes: 60, escalatesToId: l2.id });
    await repos.hierarchy.reorder((await repos.hierarchy.list()).sort((a, b) => a.name.localeCompare(b.name)).map((l) => l.id));
  }
  if ((await repos.departments.list()).length === 0) {
    for (const [name, code] of [['IT', 'IT'], ['Billing', 'BILL'], ['Operations', 'OPS']]) {
      await repos.departments.create({ id: newId(), name, code });
    }
  }
  // Demo help centre: a few realistic articles, published and indexed. Skipped if the tenant already has any.
  if ((await repos.kb.articles.list({ limit: 1 })).total === 0) {
    const kb = new KbService(store, new AiService(store, loadConfig()));
    const orders = await repos.kb.categories.create({ id: newId(), name: 'Orders and delivery', position: 1 });
    const payments = await repos.kb.categories.create({ id: newId(), name: 'Payments and refunds', position: 2 });
    const account = await repos.kb.categories.create({ id: newId(), name: 'Your account', position: 3 });
    const articles: [string, string, string[], string | null, 'public' | 'internal'][] = [
      ['How long does a refund take?', '# Refund timing\n\nRefunds for card payments are sent back to the original card within **5 working days** of us receiving the item. Your bank may take a further 2-3 days to show it.\n\n## Cash and store credit\n\nCash purchases are refunded in store on the same day. Store credit is available immediately.\n\n## Still waiting?\n\nIf more than 7 working days have passed, contact support with your order number and we will trace the payment.', ['refund', 'returns'], payments.id, 'public'],
      ['Payment failed or charged twice', '# My payment failed but I was charged\n\nIf a payment fails, the amount is often only *held* by your bank and is released automatically within **3-5 working days**. You do not need to do anything.\n\n## Charged twice\n\nIf you see two charges for one order, contact support with the order number. We will refund the duplicate charge once we have confirmed it.\n\n- Have your order number ready\n- Tell us the date and amount of each charge', ['payment', 'billing'], payments.id, 'public'],
      ['Track your order', '# Tracking an order\n\nOpen **My orders** in your account and select the order. The tracking page shows each delivery step.\n\nStandard delivery takes three working days; express delivery arrives the next working day for orders placed before 2pm.\n\n## Delivery is late\n\nIf your order is more than one day late, contact support so we can chase the carrier.', ['delivery', 'tracking'], orders.id, 'public'],
      ['Reset your password', '# Resetting a forgotten password\n\n1. Open the sign in page and choose **Forgot password**.\n2. Enter the email address on your account.\n3. Use the link we email you within one hour.\n\nIf the email does not arrive, check your spam folder and make sure you used the address registered on the account.', ['account', 'login'], account.id, 'public'],
      ['Refund approval limits (staff)', '# Refund approval limits\n\nFor staff only. Agents may approve refunds up to the limit set by their manager. Anything above goes to a manager for approval, and duplicate-charge refunds must always be checked against the payment provider first.\n\nNever share these limits with customers.', ['policy', 'refund'], payments.id, 'internal'],
    ];
    for (const [title, body, tags, categoryId, visibility] of articles) {
      const a = await repos.kb.articles.create({ id: newId(), slug: await kb.uniqueSlug(demo.id, title), title, body, tags, categoryId, visibility, authorId: null });
      await kb.publish(demo.id, a.id);
    }
    console.log(`Seeded ${articles.length} help articles.`);
  }
  // Existing demo AI settings predate the knowledge-base feature: switch it on so "Ask" works as soon as AI is enabled.
  const aiCfg = await repos.ai.getConfig();
  if (aiCfg && !aiCfg.features.includes('knowledge_search')) await repos.ai.saveConfig(aiCfg.id, { features: [...aiCfg.features, 'knowledge_search'] });

  // Demo history so the dashboards have something to show. Only for the demo tenant, only when it has no tickets,
  // and skippable with SEED_DEMO_TICKETS=false. Clearly labelled; delete the tenant's tickets to start clean.
  if (process.env.SEED_RESET_DEMO === 'true') {
    // Remove only the labelled demo tickets (and their analyses, ratings, escalations, messages) so they can be regenerated.
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });
    const ids = (await prisma.ticket.findMany({ where: { tenantId: demo.id, subject: { startsWith: '[Demo]' } }, select: { id: true } })).map((t) => t.id);
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200);
      await prisma.ticketAiAnalysis.deleteMany({ where: { ticketId: { in: chunk } } });
      await prisma.ticketRating.deleteMany({ where: { ticketId: { in: chunk } } });
      await prisma.ticketEscalation.deleteMany({ where: { ticketId: { in: chunk } } });
      await prisma.ticket.deleteMany({ where: { id: { in: chunk } } }); // messages and attachments cascade
    }
    await prisma.$disconnect();
    console.log(`Removed ${ids.length} demo tickets.`);
  }
  if (process.env.SEED_DEMO_TICKETS !== 'false' && (await repos.tickets.list({ limit: 1 })).total === 0) {
    const customer = await repos.users.findByEmail('customer@demo-retail.local');
    const agent = await repos.users.findByEmail('agent@demo-retail.local');
    const [statuses, priorities, cats, depts, levels] = await Promise.all([
      repos.ticketConfig.statuses.list(), repos.ticketConfig.priorities.list(), repos.ticketConfig.categories.list(), repos.departments.list(), repos.hierarchy.list(),
    ]);
    const kind = (k: string) => statuses.find((x) => x.kind === k)!;
    if (customer && agent && statuses.length && priorities.length) {
      let seedN = 12345;
      const rnd = () => { seedN = (seedN * 1664525 + 1013904223) % 4294967296; return seedN / 4294967296; };
      const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];
      const subjects = ['Payment deducted but order failed', 'Printer not working at store', 'Refund not received', 'POS terminal offline', 'Cannot log in to my account', 'Delivery is late', 'Invoice shows wrong amount', 'Laptop battery drains fast', 'Wrong item delivered', 'Need access to the reports'];
      const now = Date.now();
      let made = 0;
      for (let i = 0; i < 60; i++) {
        const createdAt = new Date(now - Math.floor(rnd() * 30 * 86_400_000) - 3_600_000);
        const priority = pick(priorities);
        const dept = pick(depts);
        const cat = rnd() < 0.7 ? pick(cats) : null;
        const sla = await slaFor(store, demo.id, { priorityId: priority.id, departmentId: dept.id, categoryId: cat?.id ?? null }, createdAt);
        const resolves = rnd() < 0.65;
        const firstResponseAt = rnd() < 0.9 ? new Date(createdAt.getTime() + (rnd() < 0.75 ? 4 + rnd() * 20 : 30 + rnd() * 150) * 60_000) : null;
        const resolvedAt = resolves ? new Date(createdAt.getTime() + (rnd() < 0.75 ? 0.4 + rnd() * 3.4 : 5 + rnd() * 40) * 3_600_000) : null;
        if (resolvedAt && resolvedAt.getTime() > now) continue;
        const status = resolvedAt ? kind('resolved') : rnd() < 0.2 ? kind('waiting') : kind('open');
        const late = (due: Date | null, done: Date | null) => !!due && (done ? done > due : due.getTime() < now);
        const t = await repos.tickets.create({
          id: newId(), subject: `[Demo] ${pick(subjects)}`, description: 'Sample ticket generated by the seed script for dashboard demonstration.',
          statusId: status.id, priorityId: priority.id, categoryId: cat?.id ?? null, departmentId: dept.id, requesterId: customer.id,
          assigneeId: rnd() < 0.8 ? agent.id : null, fieldValues: {}, createdAt, levelId: levels[0]?.id ?? null, levelEnteredAt: createdAt, ...sla,
          firstResponseAt, resolvedAt, firstResponseBreachedAt: late(sla.firstResponseDueAt, firstResponseAt) ? sla.firstResponseDueAt : null,
          resolutionBreachedAt: late(sla.resolutionDueAt, resolvedAt) ? sla.resolutionDueAt : null,
        });
        made++;
        if (resolvedAt && rnd() < 0.6) await repos.ratings.save({ id: newId(), ticketId: t.id, userId: customer.id, rating: Math.max(1, Math.min(5, Math.round(2.5 + rnd() * 3))), comment: null });
        if (rnd() < 0.7) {
          const score = Math.round((rnd() * 2 - 1) * 100) / 100;
          const label = score <= -0.6 ? 'very_negative' : score <= -0.2 ? 'negative' : score < 0.2 ? 'neutral' : score < 0.6 ? 'positive' : 'very_positive';
          await repos.ai.saveAnalysis({
            id: newId(), ticketId: t.id, sentiment: label, sentimentScore: score, emotion: null, intent: null, urgency: null, frustration: Math.max(0, -score),
            summary: null, suggestions: {}, sentimentTrend: [score], riskScore: Math.round(Math.max(0, -score) * 70 + rnd() * 25), riskFactors: [], model: 'demo-seed',
          });
        }
        if (rnd() < 0.12 && levels.length > 1) {
          await repos.tickets.addEscalation({ id: newId(), ticketId: t.id, fromLevelId: levels[0].id, toLevelId: levels[1].id, reason: 'demo history', auto: rnd() < 0.5 });
        }
      }
      console.log(`Seeded ${made} demo tickets for the dashboards.`);
    }
  }
  console.log('Seed complete.\n  Super admin: superadmin@platform.local\n  Demo tenant: demo-retail / admin@demo-retail.local\n  Password   :', password);
}

main().finally(() => store.disconnect());
