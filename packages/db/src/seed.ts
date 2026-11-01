/**
 * Demo/seed data ONLY.
 * Aligned with Problem Statement #15: "AI-Driven Customer Sentiment & Escalation Prediction System".
 * Multi-department enterprise structure with 16 realistic users across IT, Billing, Ops, CS, and Security.
 * Run: npm run db:seed   (env: SEED_ADMIN_PASSWORD overrides the demo passwords)
 */
import {
  newId,
  hashPassword,
  provisionTenant,
  loadConfig,
  seedTicketStarter,
  seedNotificationStarter,
  slaFor,
  AiService,
  KbService,
  TENANT_LEVEL_PERMISSIONS,
} from '@cs/core';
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
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });
    await prisma.user.create({
      data: { id: newId(), tenantId: null, email: 'superadmin@platform.local', name: 'Platform Admin', passwordHash: await hashPassword(password), isPlatformAdmin: true },
    });
    await prisma.$disconnect();
  }

  if (!(await store.platform.tenants.getBySlug('demo-retail'))) {
    const { tenant } = await provisionTenant(store, {
      slug: 'demo-retail',
      name: 'Demo Retail Enterprise',
      planCode: 'enterprise',
      admin: { email: 'admin@demo-retail.local', name: 'David Kim', password },
    });
    const repos = store.forTenant(tenant.id);
    await repos.roles.create({ id: newId(), name: 'Customer', landingPath: '/customer', permissionCodes: [] });
    await repos.roles.create({ id: newId(), name: 'L1 Agent', landingPath: '/agent', permissionCodes: ['users.view'] });
    await repos.roles.create({ id: newId(), name: 'Manager', landingPath: '/manager', permissionCodes: ['users.view', 'roles.view', 'audit.view'] });
  }

  const demo = (await store.platform.tenants.getBySlug('demo-retail'))!;
  const repos = store.forTenant(demo.id);

  // Upgrade demo tenant to enterprise plan so limits are unlimited
  const entPlan = await store.platform.plans.getByCode('enterprise');
  if (entPlan && demo.planId !== entPlan.id) {
    await store.platform.tenants.update(demo.id, { planId: entPlan.id });
  }

  // Sync role definitions and permissions
  const roleByName = async (name: string) => (await repos.roles.list()).find((r) => r.name === name);
  let customerRole = await roleByName('Customer');
  if (!customerRole) customerRole = await repos.roles.create({ id: newId(), name: 'Customer', landingPath: '/customer', permissionCodes: [] });
  let agentRole = await roleByName('L1 Agent');
  if (!agentRole) agentRole = await repos.roles.create({ id: newId(), name: 'L1 Agent', landingPath: '/agent', permissionCodes: ['users.view'] });
  let managerRole = await roleByName('Manager');
  if (!managerRole) managerRole = await repos.roles.create({ id: newId(), name: 'Manager', landingPath: '/manager', permissionCodes: ['users.view', 'roles.view', 'audit.view'] });
  const adminRole = await roleByName('Administrator');

  if (adminRole) await repos.roles.update(adminRole.id, { permissionCodes: [...TENANT_LEVEL_PERMISSIONS] });
  if (managerRole) {
    await repos.roles.update(managerRole.id, {
      permissionCodes: [
        'users.view', 'roles.view', 'audit.view', 'departments.view', 'hierarchy.view', 'reports.view',
        'tickets.view_all', 'tickets.reply', 'tickets.note', 'tickets.assign', 'tickets.edit', 'tickets.escalate',
        'ai.use', 'kb.read', 'kb.read_internal', 'kb.ask',
      ],
    });
  }
  if (customerRole) {
    await repos.roles.update(customerRole.id, {
      permissionCodes: ['tickets.create', 'tickets.view_own', 'kb.read', 'kb.ask'],
    });
  }
  if (agentRole) {
    await repos.roles.update(agentRole.id, {
      permissionCodes: [
        'users.view', 'departments.view', 'hierarchy.view', 'tickets.view_all', 'tickets.reply', 'tickets.note',
        'tickets.assign', 'tickets.edit', 'tickets.escalate', 'ai.use', 'kb.read', 'kb.read_internal', 'kb.ask',
      ],
    });
  }

  await seedTicketStarter(store, demo.id);
  await seedNotificationStarter(store, demo.id);

  // 16 Realistic enterprise users across leadership, management, agents, and customers
  const demoUsers = [
    // CX & Platform Admin
    { email: 'admin@demo-retail.local', name: 'David Kim', role: adminRole },
    // Supervisors / Department Heads (landing /manager)
    { email: 'supervisor@demo-retail.local', name: 'Elena Vance', role: managerRole },
    { email: 'manager.billing@demo-retail.local', name: 'Rachel Adams', role: managerRole },
    { email: 'manager.ops@demo-retail.local', name: 'Carlos Mendez', role: managerRole },
    { email: 'manager.cs@demo-retail.local', name: 'Jessica Taylor', role: managerRole },
    // Tier 1 & Tier 2 Support Specialists (landing /agent)
    { email: 'agent@demo-retail.local', name: 'Marcus Brody', role: agentRole },
    { email: 'agent2@demo-retail.local', name: 'Sarah Chen', role: agentRole },
    { email: 'agent.billing@demo-retail.local', name: 'Vikram Patel', role: agentRole },
    { email: 'agent.ops@demo-retail.local', name: 'James Wilson', role: agentRole },
    { email: 'agent.cs@demo-retail.local', name: 'Maya Lin', role: agentRole },
    { email: 'agent.sec@demo-retail.local', name: 'Liam Torres', role: agentRole },
    // Enterprise & Retail Client Requesters (landing /customer)
    { email: 'customer@demo-retail.local', name: 'Alex Morgan', role: customerRole },
    { email: 'customer2@demo-retail.local', name: 'Sophia Martinez', role: customerRole },
    { email: 'customer.fintech@demo-retail.local', name: 'Daniel Wu', role: customerRole },
    { email: 'customer.logistics@demo-retail.local', name: 'Emma Watson', role: customerRole },
    { email: 'customer.retail@demo-retail.local', name: 'Priya Sharma', role: customerRole },
  ];

  for (const { email, name, role } of demoUsers) {
    if (!role) continue;
    const existing = await repos.users.findByEmail(email);
    if (existing) {
      await repos.users.update(existing.id, {
        name,
        passwordHash: await hashPassword(password),
        roleIds: [role.id],
      });
    } else {
      await repos.users.create({
        id: newId(),
        email,
        name,
        passwordHash: await hashPassword(password),
        roleIds: [role.id],
      });
    }
  }

  // Hierarchy levels
  if ((await repos.hierarchy.list()).length === 0) {
    const l3 = await repos.hierarchy.create({ id: newId(), name: 'L3 Senior Infrastructure & Escalations', escalationTimeoutMinutes: 480 });
    const l2 = await repos.hierarchy.create({ id: newId(), name: 'L2 Technical & Systems Engineering', escalationTimeoutMinutes: 240, escalatesToId: l3.id });
    await repos.hierarchy.create({ id: newId(), name: 'L1 Triage & Front-Line Support', escalationTimeoutMinutes: 60, escalatesToId: l2.id });
    await repos.hierarchy.reorder((await repos.hierarchy.list()).sort((a, b) => a.name.localeCompare(b.name)).map((l) => l.id));
  }
  const levels = await repos.hierarchy.list();
  const l1Level = levels.find((l) => l.name.includes('L1')) ?? levels[0];
  const l2Level = levels.find((l) => l.name.includes('L2')) ?? levels[1] ?? levels[0];
  const l3Level = levels.find((l) => l.name.includes('L3')) ?? levels[2] ?? levels[0];

  // Retrieve user references
  const uElena = (await repos.users.findByEmail('supervisor@demo-retail.local'))!;
  const uRachel = (await repos.users.findByEmail('manager.billing@demo-retail.local'))!;
  const uCarlos = (await repos.users.findByEmail('manager.ops@demo-retail.local'))!;
  const uJessica = (await repos.users.findByEmail('manager.cs@demo-retail.local'))!;
  const uMarcus = (await repos.users.findByEmail('agent@demo-retail.local'))!;
  const uSarah = (await repos.users.findByEmail('agent2@demo-retail.local'))!;
  const uVikram = (await repos.users.findByEmail('agent.billing@demo-retail.local'))!;
  const uJames = (await repos.users.findByEmail('agent.ops@demo-retail.local'))!;
  const uMaya = (await repos.users.findByEmail('agent.cs@demo-retail.local'))!;
  const uLiam = (await repos.users.findByEmail('agent.sec@demo-retail.local'))!;
  const uAlex = (await repos.users.findByEmail('customer@demo-retail.local'))!;
  const uSophia = (await repos.users.findByEmail('customer2@demo-retail.local'))!;
  const uDaniel = (await repos.users.findByEmail('customer.fintech@demo-retail.local'))!;
  const uEmma = (await repos.users.findByEmail('customer.logistics@demo-retail.local'))!;
  const uPriya = (await repos.users.findByEmail('customer.retail@demo-retail.local'))!;

  // 5 Departments with designated Managers
  const deptDefs = [
    { code: 'IT', name: 'IT Systems & Cloud Infrastructure', managerId: uElena.id },
    { code: 'BILL', name: 'Billing & Accounts Receivable', managerId: uRachel.id },
    { code: 'OPS', name: 'Retail & Hardware Field Operations', managerId: uCarlos.id },
    { code: 'CS', name: 'Enterprise Customer Success', managerId: uJessica.id },
    { code: 'SEC', name: 'Security, Privacy & Compliance', managerId: uElena.id },
  ];
  for (const def of deptDefs) {
    const existing = (await repos.departments.list()).find((d) => d.code === def.code);
    if (!existing) {
      await repos.departments.create({ id: newId(), name: def.name, code: def.code, managerId: def.managerId });
    } else {
      await repos.departments.update(existing.id, { name: def.name, managerId: def.managerId });
    }
  }
  const allDepts = await repos.departments.list();
  const itDept = allDepts.find((d) => d.code === 'IT')!;
  const billDept = allDepts.find((d) => d.code === 'BILL')!;
  const opsDept = allDepts.find((d) => d.code === 'OPS')!;
  const csDept = allDepts.find((d) => d.code === 'CS')!;
  const secDept = allDepts.find((d) => d.code === 'SEC')!;

  // Set Department Memberships with appropriate hierarchy levels
  if (itDept && uMarcus) await repos.departments.setMember(itDept.id, uMarcus.id, l1Level.id);
  if (itDept && uSarah) await repos.departments.setMember(itDept.id, uSarah.id, l2Level.id);
  if (itDept && uLiam) await repos.departments.setMember(itDept.id, uLiam.id, l2Level.id);

  if (billDept && uVikram) await repos.departments.setMember(billDept.id, uVikram.id, l1Level.id);
  if (billDept && uSarah) await repos.departments.setMember(billDept.id, uSarah.id, l2Level.id);

  if (opsDept && uMarcus) await repos.departments.setMember(opsDept.id, uMarcus.id, l1Level.id);
  if (opsDept && uJames) await repos.departments.setMember(opsDept.id, uJames.id, l1Level.id);

  if (csDept && uMaya) await repos.departments.setMember(csDept.id, uMaya.id, l2Level.id);
  if (secDept && uLiam) await repos.departments.setMember(secDept.id, uLiam.id, l3Level.id);

  // Categories & custom fields
  const categoriesList = await repos.ticketConfig.categories.list();
  let hwCat = categoriesList.find((c) => c.name.toLowerCase().includes('hardware'));
  if (!hwCat) hwCat = await repos.ticketConfig.categories.create({ id: newId(), name: 'Hardware & Devices', position: 1 });
  let billCat = categoriesList.find((c) => c.name.toLowerCase().includes('billing'));
  if (!billCat) billCat = await repos.ticketConfig.categories.create({ id: newId(), name: 'Billing & Invoicing', position: 2 });
  let cloudCat = categoriesList.find((c) => c.name.toLowerCase().includes('cloud') || c.name.toLowerCase().includes('software'));
  if (!cloudCat) cloudCat = await repos.ticketConfig.categories.create({ id: newId(), name: 'Cloud & API Infrastructure', position: 3 });
  let secCat = categoriesList.find((c) => c.name.toLowerCase().includes('security') || c.name.toLowerCase().includes('compliance'));
  if (!secCat) secCat = await repos.ticketConfig.categories.create({ id: newId(), name: 'Security & Access Control', position: 4 });

  const existingFields = await repos.ticketConfig.fields.list();
  if (existingFields.length === 0) {
    await repos.ticketConfig.fields.create({ id: newId(), key: 'device', label: 'Hardware Device', type: 'dropdown', options: ['POS terminal', 'Handheld Barcode Scanner', 'Thermal Receipt Printer', 'Staff Laptop'], categoryId: hwCat.id, required: true, position: 1 });
    await repos.ticketConfig.fields.create({ id: newId(), key: 'store', label: 'Store / Regional Location', type: 'text', position: 2 });
    await repos.ticketConfig.fields.create({ id: newId(), key: 'invoice_ref', label: 'Invoice / Order Reference', type: 'text', categoryId: billCat.id, position: 3 });
  }

  // SLA policies
  const priorities = await repos.ticketConfig.priorities.list();
  const prioByName = (name: string) => priorities.find((p) => p.name.toLowerCase() === name.toLowerCase()) ?? priorities[0];
  const criticalPrio = prioByName('Critical');
  const highPrio = prioByName('High');
  const mediumPrio = prioByName('Medium');
  const lowPrio = prioByName('Low');

  if ((await repos.ticketConfig.slaPolicies.list()).length === 0) {
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'Default Standard SLA', firstResponseMinutes: 60, resolutionMinutes: 480, businessHoursOnly: true, position: 3 });
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'High Priority SLA', priorityId: highPrio.id, firstResponseMinutes: 30, resolutionMinutes: 240, position: 2 });
    await repos.ticketConfig.slaPolicies.create({ id: newId(), name: 'Critical Production SLA', priorityId: criticalPrio.id, firstResponseMinutes: 15, resolutionMinutes: 120, position: 1 });
  }

  // Routing rules across departments
  if ((await repos.ticketConfig.routingRules.list()).length === 0) {
    await repos.ticketConfig.routingRules.create({
      id: newId(), name: 'Billing keywords auto-routing', position: 1,
      conditions: [{ type: 'keywords', words: ['payment', 'refund', 'invoice', 'charged', 'amex', 'card', 'billing'] }],
      actions: { departmentId: billDept.id, assignStrategy: 'least_loaded' },
    });
    await repos.ticketConfig.routingRules.create({
      id: newId(), name: 'IT Infrastructure keywords auto-routing', position: 2,
      conditions: [{ type: 'keywords', words: ['gateway', 'webhook', '504', 'timeout', 'sso', 'api', 'server', 'ssl'] }],
      actions: { departmentId: itDept.id, assignStrategy: 'least_loaded' },
    });
    await repos.ticketConfig.routingRules.create({
      id: newId(), name: 'Hardware & POS keywords auto-routing', position: 3,
      conditions: [{ type: 'keywords', words: ['pos', 'printer', 'scanner', 'barcode', 'terminal', 'register', 'screen'] }],
      actions: { departmentId: opsDept.id, assignStrategy: 'least_loaded' },
    });
    await repos.ticketConfig.routingRules.create({
      id: newId(), name: 'Security & Compliance keywords auto-routing', position: 4,
      conditions: [{ type: 'keywords', words: ['soc2', 'audit', 'gdpr', 'pentest', 'compliance', 'security'] }],
      actions: { departmentId: secDept.id, assignStrategy: 'least_loaded' },
    });
  }

  // Enable full AI features with Groq
  const aiCfg = await repos.ai.getConfig();
  const allFeatures = ['sentiment', 'escalation_risk', 'summary', 'draft_reply', 'suggestions', 'knowledge_search'];
  if (aiCfg) {
    await repos.ai.saveConfig(aiCfg.id, {
      enabled: true,
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      autoAnalyze: true,
      riskThreshold: 70,
      features: Array.from(new Set([...aiCfg.features, ...allFeatures])),
    });
  } else {
    await repos.ai.saveConfig(newId(), {
      enabled: true,
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      autoAnalyze: true,
      riskThreshold: 70,
      features: allFeatures,
    });
  }

  // Clean wipe old tickets and notifications for fresh showcase demo
  const { PrismaClient } = await import('@prisma/client');
  const prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL ?? 'file:./dev.db' } } });

  console.log('Resetting old demo tickets and notifications for clean enterprise showcase...');
  await prisma.notification.deleteMany({ where: { tenantId: demo.id } });
  await prisma.ticketAiAnalysis.deleteMany({ where: { tenantId: demo.id } });
  await prisma.ticketRating.deleteMany({ where: { tenantId: demo.id } });
  await prisma.ticketEscalation.deleteMany({ where: { tenantId: demo.id } });
  await prisma.ticketMessage.deleteMany({ where: { tenantId: demo.id } });
  await prisma.ticket.deleteMany({ where: { tenantId: demo.id } });

  const statuses = await repos.ticketConfig.statuses.list();
  const kind = (k: string) => statuses.find((x) => x.kind === k)!;

  const openStatus = kind('open');
  const waitingStatus = kind('waiting');
  const resolvedStatus = kind('resolved');

  const now = Date.now();

  // =========================================================================
  // SHOWCASE TICKET 1: Production Sev-1 Webhook Gateway 504 Timeouts (IT, Risk 91%)
  // =========================================================================
  const t1Created = new Date(now - 120 * 60_000);
  const t1Sla = await slaFor(store, demo.id, { priorityId: criticalPrio.id, departmentId: itDept.id, categoryId: cloudCat.id }, t1Created);
  const t1FirstResponse = new Date(now - 90 * 60_000);

  const t1 = await repos.tickets.create({
    id: newId(),
    subject: 'Production Webhook Gateway 504 Timeouts affecting payment settlement',
    description: 'We are observing intermittent 504 Gateway Timeouts from your primary payment webhook ingestion endpoint (api.retail-gateway.io/v1/settlements). Over 14% of transactions failed during our morning peak volume window (09:00 - 10:30 UTC). Please investigate urgently as this is impacting our transaction throughput and SLA compliance.',
    statusId: openStatus.id,
    priorityId: criticalPrio.id,
    categoryId: cloudCat.id,
    departmentId: itDept.id,
    requesterId: uAlex.id,
    assigneeId: uMarcus.id,
    fieldValues: { store: 'US-East Gateway Hub' },
    createdAt: t1Created,
    levelId: l1Level.id,
    levelEnteredAt: t1Created,
    firstResponseAt: t1FirstResponse,
    ...t1Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t1.id, authorId: uAlex.id, kind: 'public',
    body: 'We are observing intermittent 504 Gateway Timeouts from your primary payment webhook ingestion endpoint (api.retail-gateway.io/v1/settlements). Over 14% of transactions failed during our morning peak volume window (09:00 - 10:30 UTC). Please investigate urgently as this is impacting our transaction throughput and SLA compliance.',
    createdAt: t1Created,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t1.id, authorId: uMarcus.id, kind: 'public',
    body: "Hi Alex, thank you for reporting this. I've looked at our edge metrics and all load balancers are responding normally. Could you confirm if you're sending requests with standard keep-alive headers, and verify that your egress firewall isn't throttling the outbound connection pool?",
    createdAt: t1FirstResponse,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t1.id, authorId: uAlex.id, kind: 'public',
    body: 'Marcus, this is definitely NOT on our end. We have already verified our edge egress firewalls and TCP dumps show the connection drops are originating from your upstream proxy with HTTP 504. Transactions are now stalling and our merchant partners are threatening contract penalties! We need senior engineering escalation immediately before financial reconciliation closes at 14:00!',
    createdAt: new Date(now - 45 * 60_000),
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t1.id, sentiment: 'very_negative', sentimentScore: -0.92, emotion: 'frustration', intent: 'technical_escalation', urgency: 'high', frustration: 0.95,
    summary: 'Critical webhook gateway 504 timeout affecting 14% of payment settlements. Customer ruled out egress network issues with TCP dumps and is facing immediate merchant contractual financial penalties. Urgent senior infrastructure intervention requested.',
    suggestions: { categoryId: cloudCat.id, departmentId: itDept.id, priorityId: criticalPrio.id },
    sentimentTrend: [0.05, -0.55, -0.92], riskScore: 91,
    riskFactors: [
      { name: 'Frustration Surge', contribution: 40, detail: 'Customer expressed intense distress: merchant contract penalties and financial reconciliation deadline.' },
      { name: 'Negative Sentiment Trajectory', contribution: 30, detail: 'Sharp downward trajectory from +0.05 to -0.92 over consecutive turns.' },
      { name: 'Sev-1 Financial Impact', contribution: 21, detail: 'Production revenue-blocking failure affecting active payment settlement pipelines.' },
    ],
    riskAlertedAt: new Date(now - 40 * 60_000), firstRiskScore: 35, firstAnalysedAt: new Date(now - 110 * 60_000), model: 'groq:openai/gpt-oss-20b',
  });

  // Automated supervisor notification for Elena Vance (IT Manager)
  await repos.notifications.inbox.create({
    id: newId(), userId: uElena.id, event: 'ticket.escalation_risk', ticketId: t1.id,
    title: `High escalation risk on ticket #${t1.number}`, body: `${t1.subject} has an AI escalation risk of 91%.`, link: `/agent/tickets/${t1.id}`,
  });
  await repos.notifications.inbox.create({
    id: newId(), userId: uMarcus.id, event: 'ticket.escalation_risk', ticketId: t1.id,
    title: `High escalation risk on ticket #${t1.number}`, body: `${t1.subject} has an AI escalation risk of 91%.`, link: `/agent/tickets/${t1.id}`,
  });

  // =========================================================================
  // SHOWCASE TICKET 2: Duplicate $14,500 Subscription Charge (Billing, Risk 81%)
  // =========================================================================
  const t2Created = new Date(now - 240 * 60_000);
  const t2Sla = await slaFor(store, demo.id, { priorityId: highPrio.id, departmentId: billDept.id, categoryId: billCat.id }, t2Created);
  const t2FirstResponse = new Date(now - 120 * 60_000);

  const t2 = await repos.tickets.create({
    id: newId(),
    subject: 'Duplicate Enterprise Annual Subscription charge ($14,500) on corporate AMEX',
    description: 'Our accounting team noticed a duplicate debit of $14,500 on our corporate credit card ending in 4122 this morning under invoice reference #INV-2026-9812. Our approved purchase order was only for single annual renewal. Please issue an immediate reversal before our monthly card statement cuts today.',
    statusId: openStatus.id,
    priorityId: highPrio.id,
    categoryId: billCat.id,
    departmentId: billDept.id,
    requesterId: uAlex.id,
    assigneeId: uVikram.id,
    fieldValues: { invoice_ref: 'INV-2026-9812' },
    createdAt: t2Created,
    levelId: l2Level.id,
    levelEnteredAt: t2Created,
    firstResponseAt: t2FirstResponse,
    ...t2Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t2.id, authorId: uAlex.id, kind: 'public',
    body: 'Our accounting team noticed a duplicate debit of $14,500 on our corporate credit card ending in 4122 this morning under invoice reference #INV-2026-9812. Our approved purchase order was only for single annual renewal. Please issue an immediate reversal before our monthly card statement cuts today.',
    createdAt: t2Created,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t2.id, authorId: uVikram.id, kind: 'public',
    body: "Hello Alex, I've opened a billing inquiry ticket with our merchant bank acquirer to verify transaction settlement IDs. I will update you once their clearing team gets back to us within 2 business days.",
    createdAt: t2FirstResponse,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t2.id, authorId: uAlex.id, kind: 'public',
    body: 'Two business days is unacceptable! That duplicate charge has frozen our department card limit for ongoing marketing campaigns. I need this escalated to your finance controller right now to cancel the second authorization today!',
    createdAt: new Date(now - 60 * 60_000),
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t2.id, sentiment: 'negative', sentimentScore: -0.74, emotion: 'anger', intent: 'billing_dispute', urgency: 'high', frustration: 0.82,
    summary: 'Duplicate $14,500 corporate card charge causing credit line exhaustion. Customer refuses standard 2-day turnaround and demands same-day authorization void.',
    suggestions: { categoryId: billCat.id, departmentId: billDept.id, priorityId: highPrio.id },
    sentimentTrend: [-0.2, -0.74], riskScore: 81,
    riskFactors: [
      { name: 'High Dollar Amount Dispute', contribution: 35, detail: '$14,500 unauthorized transaction impacting corporate operations.' },
      { name: 'Unacceptable SLA Rejection', contribution: 28, detail: 'Customer explicitly rejected 2-day turnaround; demanded immediate escalation.' },
      { name: 'Card Limit Freeze', contribution: 18, detail: 'Severe business impact on customer marketing operations.' },
    ],
    riskAlertedAt: new Date(now - 55 * 60_000), firstRiskScore: 48, firstAnalysedAt: new Date(now - 230 * 60_000), model: 'groq:openai/gpt-oss-20b',
  });

  // Alert for Rachel Adams (Billing Manager) and Elena Vance (Escalations Supervisor)
  await repos.notifications.inbox.create({
    id: newId(), userId: uRachel.id, event: 'ticket.escalation_risk', ticketId: t2.id,
    title: `High escalation risk on ticket #${t2.number}`, body: `${t2.subject} has an AI escalation risk of 81%.`, link: `/agent/tickets/${t2.id}`,
  });
  await repos.notifications.inbox.create({
    id: newId(), userId: uElena.id, event: 'ticket.escalation_risk', ticketId: t2.id,
    title: `High escalation risk on ticket #${t2.number}`, body: `${t2.subject} has an AI escalation risk of 81%.`, link: `/agent/tickets/${t2.id}`,
  });

  // =========================================================================
  // SHOWCASE TICKET 3: Damaged Scanners - CSAT Recovery (Ops, 5-Star CSAT)
  // =========================================================================
  const t3Created = new Date(now - 48 * 3_600_000);
  const t3Sla = await slaFor(store, demo.id, { priorityId: highPrio.id, departmentId: opsDept.id, categoryId: hwCat.id }, t3Created);
  const t3FirstResponse = new Date(now - 46 * 3_600_000);
  const t3Resolved = new Date(now - 28 * 3_600_000);

  const t3 = await repos.tickets.create({
    id: newId(),
    subject: 'Damaged warehouse barcode scanners batch delivery (Order #PO-88412)',
    description: 'We received our delivery of 12 wireless handheld barcode scanners today and 5 boxes arrived completely crushed, with cracked optical sensors. This halts our seasonal inventory audit starting tomorrow morning! Unbelievably poor packaging.',
    statusId: resolvedStatus.id,
    priorityId: highPrio.id,
    categoryId: hwCat.id,
    departmentId: opsDept.id,
    requesterId: uSophia.id,
    assigneeId: uJames.id,
    fieldValues: { device: 'Handheld Barcode Scanner', store: 'Central Warehouse Hub' },
    createdAt: t3Created,
    levelId: l1Level.id,
    levelEnteredAt: t3Created,
    firstResponseAt: t3FirstResponse,
    resolvedAt: t3Resolved,
    ...t3Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t3.id, authorId: uSophia.id, kind: 'public',
    body: 'We received our delivery of 12 wireless handheld barcode scanners today and 5 boxes arrived completely crushed, with cracked optical sensors. This halts our seasonal inventory audit starting tomorrow morning! Unbelievably poor packaging.',
    createdAt: t3Created,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t3.id, authorId: uJames.id, kind: 'public',
    body: 'Sophia, I am so sorry about this shipment failure. I completely understand this jeopardizes your inventory audit. I have immediately dispatched 5 replacement scanners via priority courier with guaranteed delivery before 08:00 AM tomorrow, and pre-printed prepaid return labels for the damaged units. Tracking #EXP-992819.',
    createdAt: t3FirstResponse,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t3.id, authorId: uSophia.id, kind: 'public',
    body: 'The replacements arrived at 07:30 AM in perfect condition and our team is running the audit right now without delay! Thank you so much for the exceptional and prompt turnaround, James!',
    createdAt: t3Resolved,
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t3.id, sentiment: 'positive', sentimentScore: 0.85, emotion: 'relief', intent: 'hardware_replacement', urgency: 'low', frustration: 0.0,
    summary: 'Rapid courier replacement of 5 damaged warehouse scanners salvaged customer inventory audit schedule. Exceptional CSAT recovery.',
    suggestions: { categoryId: hwCat.id, departmentId: opsDept.id, priorityId: highPrio.id },
    sentimentTrend: [-0.8, 0.2, 0.85], riskScore: 12, riskFactors: [], model: 'groq:openai/gpt-oss-20b',
  });
  await repos.ratings.save({
    id: newId(), ticketId: t3.id, userId: uSophia.id, rating: 5, comment: 'Remarkable service! James turned around an urgent crisis in less than 24 hours.',
  });

  // =========================================================================
  // SHOWCASE TICKET 4: Store #402 POS Terminal Touchscreen (Ops, Risk 76%)
  // =========================================================================
  const t4Created = new Date(now - 36 * 3_600_000);
  const t4Sla = await slaFor(store, demo.id, { priorityId: highPrio.id, departmentId: opsDept.id, categoryId: hwCat.id }, t4Created);
  const t4FirstResponse = new Date(now - 34 * 3_600_000);

  const t4 = await repos.tickets.create({
    id: newId(),
    subject: 'Store #402 POS Checkout Terminal touchscreen unresponsive',
    description: 'Register #3 at Store #402 is experiencing recurring freeze-ups after the latest 4.2 firmware rollout. The screen becomes completely unresponsive to touch inputs, forcing store cashiers to reboot the machine mid-transaction. We had this marked resolved yesterday but the issue recurred during lunch rush.',
    statusId: waitingStatus.id,
    priorityId: highPrio.id,
    categoryId: hwCat.id,
    departmentId: opsDept.id,
    requesterId: uSophia.id,
    assigneeId: uMarcus.id,
    fieldValues: { device: 'POS terminal', store: 'Store #402 Metro West' },
    createdAt: t4Created,
    levelId: l2Level.id,
    levelEnteredAt: new Date(now - 12 * 3_600_000),
    firstResponseAt: t4FirstResponse,
    ...t4Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t4.id, authorId: uSophia.id, kind: 'public',
    body: 'Register #3 at Store #402 is experiencing recurring freeze-ups after the latest 4.2 firmware rollout. The screen becomes completely unresponsive to touch inputs, forcing store cashiers to reboot the machine mid-transaction.',
    createdAt: t4Created,
  });
  await repos.tickets.addEscalation({
    id: newId(), ticketId: t4.id, fromLevelId: l1Level.id, toLevelId: l2Level.id,
    reason: 'Touchscreen driver kernel crash logs require L2 systems engineering diagnostics', auto: false, actorId: uMarcus.id,
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t4.id, sentiment: 'negative', sentimentScore: -0.58, emotion: 'frustration', intent: 'hardware_repair', urgency: 'high', frustration: 0.65,
    summary: 'Store checkout terminal recurring freeze following v4.2 firmware upgrade. Ticket was reopened after temporary fix failed during peak store volume.',
    suggestions: { categoryId: hwCat.id, departmentId: opsDept.id, priorityId: highPrio.id },
    sentimentTrend: [-0.3, -0.58], riskScore: 76,
    riskFactors: [
      { name: 'Reopened Ticket Pattern', contribution: 45, detail: 'Ticket was reopened after previously marked resolved; hardware bug unresolved.' },
      { name: 'Physical Store Impact', contribution: 20, detail: 'Store #402 checkout register lane blocked during business hours.' },
      { name: 'L2 Escalation', contribution: 11, detail: 'Escalated from L1 Support to L2 Technical for driver analysis.' },
    ],
    riskAlertedAt: new Date(now - 20 * 60_000), firstRiskScore: 42, firstAnalysedAt: new Date(now - 35 * 3_600_000), model: 'groq:openai/gpt-oss-20b',
  });

  // Alert Carlos Mendez (Ops Manager) and Elena Vance (Supervisor)
  await repos.notifications.inbox.create({
    id: newId(), userId: uCarlos.id, event: 'ticket.escalation_risk', ticketId: t4.id,
    title: `High escalation risk on ticket #${t4.number}`, body: `${t4.subject} has an AI escalation risk of 76%.`, link: `/agent/tickets/${t4.id}`,
  });
  await repos.notifications.inbox.create({
    id: newId(), userId: uElena.id, event: 'ticket.escalation_risk', ticketId: t4.id,
    title: `High escalation risk on ticket #${t4.number}`, body: `${t4.subject} has an AI escalation risk of 76%.`, link: `/agent/tickets/${t4.id}`,
  });

  // =========================================================================
  // SHOWCASE TICKET 5: Enterprise QBR SLA Breach Penalty (Customer Success, Risk 88%)
  // =========================================================================
  const t5Created = new Date(now - 180 * 60_000);
  const t5Sla = await slaFor(store, demo.id, { priorityId: criticalPrio.id, departmentId: csDept.id, categoryId: cloudCat.id }, t5Created);
  const t5FirstResponse = new Date(now - 140 * 60_000);

  const t5 = await repos.tickets.create({
    id: newId(),
    subject: 'Enterprise Contract QBR SLA Breach Penalty Notice ($25,000 credit dispute)',
    description: 'Notice of contractual service level penalty per Section 8.4 of QuantumPay Enterprise Agreement. System downtime across September exceeded 99.95% availability threshold by 47 minutes. We demand immediate $25,000 SLA service credit application prior to contract renewal execution.',
    statusId: openStatus.id,
    priorityId: criticalPrio.id,
    categoryId: cloudCat.id,
    departmentId: csDept.id,
    requesterId: uDaniel.id,
    assigneeId: uMaya.id,
    fieldValues: { invoice_ref: 'SLA-PENALTY-QP2026' },
    createdAt: t5Created,
    levelId: l2Level.id,
    levelEnteredAt: t5Created,
    firstResponseAt: t5FirstResponse,
    ...t5Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t5.id, authorId: uDaniel.id, kind: 'public',
    body: 'Notice of contractual service level penalty per Section 8.4 of QuantumPay Enterprise Agreement. System downtime across September exceeded 99.95% availability threshold by 47 minutes. We demand immediate $25,000 SLA service credit application prior to contract renewal execution.',
    createdAt: t5Created,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t5.id, authorId: uMaya.id, kind: 'public',
    body: 'Hello Daniel, thank you for providing the service audit report. I am currently reconciling the incident timeline with our VP of Infrastructure and our legal finance team.',
    createdAt: t5FirstResponse,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t5.id, authorId: uDaniel.id, kind: 'public',
    body: 'Maya, our procurement board is voting on our annual contract renewal on Friday. If this $25,000 credit is not officially approved and signed off by tomorrow 5 PM, we will freeze all renewals and initiate vendor transition.',
    createdAt: new Date(now - 50 * 60_000),
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t5.id, sentiment: 'very_negative', sentimentScore: -0.88, emotion: 'anger', intent: 'contract_dispute', urgency: 'high', frustration: 0.9,
    summary: 'Contractual $25,000 SLA credit dispute tied to enterprise contract renewal deadline. Customer threatened immediate vendor transition if credit is not approved within 24 hours.',
    suggestions: { categoryId: cloudCat.id, departmentId: csDept.id, priorityId: criticalPrio.id },
    sentimentTrend: [-0.65, -0.88], riskScore: 88,
    riskFactors: [
      { name: 'Contract Churn Threat', contribution: 45, detail: 'Enterprise customer explicitly threatened vendor transition before renewal.' },
      { name: 'High Dollar Financial Penalty', contribution: 25, detail: '$25,000 contractual service credit demanded.' },
      { name: 'Executive Procurement Deadline', contribution: 18, detail: 'Strict 24-hour ultimatum before procurement board vote.' },
    ],
    riskAlertedAt: new Date(now - 45 * 60_000), firstRiskScore: 60, firstAnalysedAt: new Date(now - 170 * 60_000), model: 'groq:openai/gpt-oss-20b',
  });

  // Alert Jessica Taylor (CS Manager) and Elena Vance (Supervisor)
  await repos.notifications.inbox.create({
    id: newId(), userId: uJessica.id, event: 'ticket.escalation_risk', ticketId: t5.id,
    title: `High escalation risk on ticket #${t5.number}`, body: `${t5.subject} has an AI escalation risk of 88%.`, link: `/agent/tickets/${t5.id}`,
  });
  await repos.notifications.inbox.create({
    id: newId(), userId: uElena.id, event: 'ticket.escalation_risk', ticketId: t5.id,
    title: `High escalation risk on ticket #${t5.number}`, body: `${t5.subject} has an AI escalation risk of 88%.`, link: `/agent/tickets/${t5.id}`,
  });

  // =========================================================================
  // SHOWCASE TICKET 6: SOC2 Type II Audit Evidence Report (Security, Positive / Low Risk)
  // =========================================================================
  const t6Created = new Date(now - 300 * 60_000);
  const t6Sla = await slaFor(store, demo.id, { priorityId: mediumPrio.id, departmentId: secDept.id, categoryId: secCat.id }, t6Created);
  const t6FirstResponse = new Date(now - 220 * 60_000);
  const t6Resolved = new Date(now - 90 * 60_000);

  const t6 = await repos.tickets.create({
    id: newId(),
    subject: 'SOC2 Type II Annual Audit Evidence & Pentest Vulnerability Assessment Report',
    description: 'We are preparing for our annual external ISO 27001 and SOC2 Type II compliance audit. Could your security team please provide the latest signed SOC2 report and executive summary of the Q3 third-party penetration test?',
    statusId: resolvedStatus.id,
    priorityId: mediumPrio.id,
    categoryId: secCat.id,
    departmentId: secDept.id,
    requesterId: uEmma.id,
    assigneeId: uLiam.id,
    fieldValues: {},
    createdAt: t6Created,
    levelId: l3Level.id,
    levelEnteredAt: t6Created,
    firstResponseAt: t6FirstResponse,
    resolvedAt: t6Resolved,
    ...t6Sla,
  });

  await repos.tickets.addMessage({
    id: newId(), ticketId: t6.id, authorId: uEmma.id, kind: 'public',
    body: 'We are preparing for our annual external ISO 27001 and SOC2 Type II compliance audit. Could your security team please provide the latest signed SOC2 report and executive summary of the Q3 third-party penetration test?',
    createdAt: t6Created,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t6.id, authorId: uLiam.id, kind: 'public',
    body: 'Hello Emma, absolutely. I have uploaded our certified SOC2 Type II report for the period ending August 31, along with the sanitized executive penetration testing summary. All items are verified clean.',
    createdAt: t6FirstResponse,
  });
  await repos.tickets.addMessage({
    id: newId(), ticketId: t6.id, authorId: uEmma.id, kind: 'public',
    body: 'Documents received and reviewed by our security officer. Everything meets our audit requirements. Thank you Liam for the fast delivery!',
    createdAt: t6Resolved,
  });

  await repos.ai.saveAnalysis({
    id: newId(), ticketId: t6.id, sentiment: 'positive', sentimentScore: 0.78, emotion: 'satisfaction', intent: 'compliance_audit', urgency: 'low', frustration: 0.0,
    summary: 'Annual SOC2 Type II compliance audit documents and penetration test summary provided to client security officer within SLA.',
    suggestions: { categoryId: secCat.id, departmentId: secDept.id, priorityId: mediumPrio.id },
    sentimentTrend: [0.35, 0.78], riskScore: 8, riskFactors: [], model: 'groq:openai/gpt-oss-20b',
  });
  await repos.ratings.save({
    id: newId(), ticketId: t6.id, userId: uEmma.id, rating: 5, comment: 'Speedy compliance support. Outstanding security documentation.',
  });

  // =========================================================================
  // 60+ REALISTIC 30-DAY HISTORICAL TICKETS Across All 5 Departments & All Users
  // =========================================================================
  const historicalScenarios = [
    // IT Infrastructure
    { subj: 'VPN connection dropped during remote desktop engineering session', dept: itDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Single sign-on MFA token synchronization error on corporate Okta', dept: itDept, cat: cloudCat, prio: highPrio },
    { subj: 'Automated order synchronization webhook returning HTTP 500 error', dept: itDept, cat: cloudCat, prio: highPrio },
    { subj: 'SSL certificate expiry warning on regional store API gateway', dept: itDept, cat: cloudCat, prio: criticalPrio },
    { subj: 'Requesting developer API key with read-only catalog access', dept: itDept, cat: cloudCat, prio: lowPrio },
    { subj: 'Scheduled database backup job failed with network timeout error', dept: itDept, cat: cloudCat, prio: highPrio },
    { subj: 'Payment gateway latency spike during promotional flash sale', dept: itDept, cat: cloudCat, prio: criticalPrio },
    { subj: 'Store Wi-Fi deadzone affecting wireless barcode reader terminal', dept: itDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Requesting sandbox environment credentials for payment API test', dept: itDept, cat: cloudCat, prio: lowPrio },
    { subj: 'Bulk customer CSV contact import timing out after 1000 rows', dept: itDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Webhook delivery retry policy documentation request', dept: itDept, cat: cloudCat, prio: lowPrio },
    { subj: 'E-commerce shopping cart calculation rounding discrepancy', dept: itDept, cat: cloudCat, prio: highPrio },

    // Billing & Accounts
    { subj: 'Requesting PDF copy of Q3 enterprise platform tax invoice', dept: billDept, cat: billCat, prio: lowPrio },
    { subj: 'Discrepancy in monthly regional sales tax calculation report', dept: billDept, cat: billCat, prio: highPrio },
    { subj: 'Billing address update required for secondary subsidiary entity', dept: billDept, cat: billCat, prio: lowPrio },
    { subj: 'Delayed ACH wire transfer clearance for bulk stock replenishment', dept: billDept, cat: billCat, prio: highPrio },
    { subj: 'Quarterly merchant processing statement reconciliation query', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Corporate card renewal update on recurring software plan', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Invoice itemization clarification for bulk hardware delivery', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Incorrect currency symbol displaying on UK customer invoices', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Overcharge of $45 on delivery surcharge for oversized package', dept: billDept, cat: billCat, prio: lowPrio },
    { subj: 'Tax exemption certificate verification for non-profit foundation', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Refund status inquiry for returned defective laser scanner', dept: billDept, cat: billCat, prio: mediumPrio },
    { subj: 'Credit card chargeback inquiry notice for order #88129', dept: billDept, cat: billCat, prio: highPrio },

    // Retail & Field Operations
    { subj: 'Store #108 laser barcode scanner USB interface disconnected', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'Thermal receipt printer roller jammed at checkout counter 4', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'Staff workstation blue screen after mandatory security patch', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'Warehouse handheld RFID inventory scanner won’t connect to Wi-Fi', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'Credit card terminal PIN pad unresponsive during store rush', dept: opsDept, cat: hwCat, prio: criticalPrio },
    { subj: 'Store employee badge credentials not syncing with front entrance POS', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'POS terminal power supply replacement needed for Counter 1', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'Barcode scanner calibration guide requested for new warehouse shift', dept: opsDept, cat: hwCat, prio: lowPrio },
    { subj: 'Receipt paper sensor calibration error on register #5', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'Customer loyalty points not crediting on in-store mobile scan', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'Wireless inventory scanner battery replacement batch order', dept: opsDept, cat: hwCat, prio: lowPrio },
    { subj: 'POS touch display ghost touch inputs on Counter 2 register', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'Receipt printer thermal printhead faded output maintenance', dept: opsDept, cat: hwCat, prio: mediumPrio },
    { subj: 'Card reader contactless NFC sensor intermittently failing', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'POS terminal cash drawer solenoid trigger failure on transaction', dept: opsDept, cat: hwCat, prio: highPrio },
    { subj: 'Store checkout scale tare weight calibration verification needed', dept: opsDept, cat: hwCat, prio: mediumPrio },

    // Customer Success & Enterprise Onboarding
    { subj: 'Enterprise SLA metrics report export for executive quarterly review', dept: csDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Regional store expansion onboarding and license provisioning plan', dept: csDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Staff training webinar scheduling for new cashier software release', dept: csDept, cat: cloudCat, prio: lowPrio },
    { subj: 'Custom executive analytics dashboard configuration request', dept: csDept, cat: cloudCat, prio: mediumPrio },
    { subj: 'Annual volume discount tier review for upcoming fiscal year', dept: csDept, cat: billCat, prio: highPrio },
    { subj: 'Enterprise dedicated support manager check-in agenda review', dept: csDept, cat: cloudCat, prio: lowPrio },
    { subj: 'Multi-store inventory sync feature demonstration request', dept: csDept, cat: cloudCat, prio: lowPrio },
    { subj: 'API rate limit increase request for Black Friday traffic surge', dept: csDept, cat: cloudCat, prio: criticalPrio },

    // Security & Compliance
    { subj: 'User permission escalation for regional supply chain auditor', dept: secDept, cat: secCat, prio: mediumPrio },
    { subj: 'GDPR right-to-be-forgotten customer data erasure verification', dept: secDept, cat: secCat, prio: highPrio },
    { subj: 'Annual disaster recovery simulation failover test verification', dept: secDept, cat: secCat, prio: mediumPrio },
    { subj: 'Two-factor authentication mandatory enforcement status review', dept: secDept, cat: secCat, prio: lowPrio },
    { subj: 'Vendor risk assessment security questionnaire submission (SIG Core)', dept: secDept, cat: secCat, prio: mediumPrio },
    { subj: 'Audit log export for internal corporate finance security review', dept: secDept, cat: secCat, prio: mediumPrio },
  ];

  const agentPool = [uMarcus, uSarah, uVikram, uJames, uMaya, uLiam];
  const customerPool = [uAlex, uSophia, uDaniel, uEmma, uPriya];

  let seedN = 543210987;
  const rnd = () => {
    seedN = (seedN * 1664525 + 1013904223) % 4294967296;
    return seedN / 4294967296;
  };
  const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)];

  let historyCount = 0;
  for (let i = 0; i < historicalScenarios.length; i++) {
    const scenario = historicalScenarios[i];
    const daysAgo = Math.floor(rnd() * 29) + 1;
    const createdAt = new Date(now - (daysAgo * 86_400_000 + Math.floor(rnd() * 12 * 3_600_000)));

    const priority = scenario.prio;
    const dept = scenario.dept;
    const cat = scenario.cat;
    const requester = pick(customerPool);
    const assignee = pick(agentPool);

    const sla = await slaFor(store, demo.id, { priorityId: priority.id, departmentId: dept.id, categoryId: cat.id }, createdAt);
    const resolves = rnd() < 0.78;
    const firstResponseAt = rnd() < 0.95 ? new Date(createdAt.getTime() + (rnd() < 0.7 ? 6 + rnd() * 22 : 35 + rnd() * 120) * 60_000) : null;
    const resolvedAt = resolves ? new Date(createdAt.getTime() + (rnd() < 0.7 ? 0.6 + rnd() * 3.5 : 5 + rnd() * 32) * 3_600_000) : null;

    if (resolvedAt && resolvedAt.getTime() > now) continue;
    const status = resolvedAt ? resolvedStatus : rnd() < 0.25 ? waitingStatus : openStatus;
    const late = (due: Date | null, done: Date | null) => !!due && (done ? done > due : due.getTime() < now);

    const t = await repos.tickets.create({
      id: newId(),
      subject: scenario.subj,
      description: `Support ticket regarding "${scenario.subj}". Logs, customer account credentials, and system details recorded.`,
      statusId: status.id,
      priorityId: priority.id,
      categoryId: cat.id,
      departmentId: dept.id,
      requesterId: requester.id,
      assigneeId: assignee.id,
      fieldValues: cat.name.includes('Hardware') ? { device: pick(['POS terminal', 'Handheld Barcode Scanner', 'Thermal Receipt Printer', 'Staff Laptop']), store: `Store #${100 + Math.floor(rnd() * 400)}` } : {},
      createdAt,
      levelId: l1Level.id,
      levelEnteredAt: createdAt,
      ...sla,
      firstResponseAt,
      resolvedAt,
      firstResponseBreachedAt: late(sla.firstResponseDueAt, firstResponseAt) ? sla.firstResponseDueAt : null,
      resolutionBreachedAt: late(sla.resolutionDueAt, resolvedAt) ? sla.resolutionDueAt : null,
    });
    historyCount++;

    // Initial customer message
    await repos.tickets.addMessage({
      id: newId(), ticketId: t.id, authorId: requester.id, kind: 'public',
      body: `Support ticket regarding "${scenario.subj}". Please examine our logs and provide resolution update.`,
      createdAt,
    });

    if (firstResponseAt) {
      await repos.tickets.addMessage({
        id: newId(), ticketId: t.id, authorId: assignee.id, kind: 'public',
        body: `Hello ${requester.name.split(' ')[0]}, thank you for reaching out. We have logged ticket #${t.number} and our engineering team is investigating.`,
        createdAt: firstResponseAt,
      });
    }

    if (resolvedAt) {
      await repos.tickets.addMessage({
        id: newId(), ticketId: t.id, authorId: assignee.id, kind: 'public',
        body: `The reported issue has been diagnosed, resolved, and verified in production. Please reply if you require additional assistance.`,
        createdAt: resolvedAt,
      });
      if (rnd() < 0.6) {
        await repos.ratings.save({
          id: newId(), ticketId: t.id, userId: requester.id,
          rating: Math.max(1, Math.min(5, Math.round(3.0 + rnd() * 2.5))),
          comment: rnd() < 0.35 ? 'Helpful and fast response.' : null,
        });
      }
    }

    // AI sentiment & risk score distribution
    const score = Math.round((rnd() * 1.8 - 0.9) * 100) / 100;
    const label = score <= -0.6 ? 'very_negative' : score <= -0.2 ? 'negative' : score < 0.2 ? 'neutral' : score < 0.6 ? 'positive' : 'very_positive';
    const isHighRisk = rnd() < 0.12;
    const riskScore = isHighRisk ? Math.floor(72 + rnd() * 22) : Math.floor(Math.max(0, -score) * 45 + rnd() * 25);

    await repos.ai.saveAnalysis({
      id: newId(),
      ticketId: t.id,
      sentiment: label,
      sentimentScore: score,
      emotion: score < -0.4 ? 'frustrated' : score > 0.4 ? 'satisfied' : 'neutral',
      intent: 'support_query',
      urgency: priority.name === 'Critical' || priority.name === 'High' ? 'high' : 'medium',
      frustration: Math.max(0, -score),
      summary: `Automated summary: Ticket regarding ${scenario.subj}. Customer sentiment is ${label}.`,
      suggestions: { categoryId: cat.id, departmentId: dept.id, priorityId: priority.id },
      sentimentTrend: [Math.round((score - 0.2 + rnd() * 0.4) * 100) / 100, score],
      riskScore,
      riskFactors: riskScore >= 70 ? [
        { name: 'SLA Escalation Risk', contribution: 40, detail: 'High priority query nearing resolution threshold.' },
        { name: 'Negative Customer Sentiment', contribution: 35, detail: 'Consecutive negative expressions in conversation transcript.' },
      ] : [],
      riskAlertedAt: riskScore >= 70 ? new Date(createdAt.getTime() + 45 * 60_000) : null,
      firstRiskScore: Math.floor(riskScore * 0.7),
      firstAnalysedAt: createdAt,
      model: 'groq:openai/gpt-oss-20b',
    });

    // Alert the department manager if high risk and open
    if (riskScore >= 70 && status.kind !== 'resolved') {
      const deptManagerId = dept.managerId ?? uElena.id;
      await repos.notifications.inbox.create({
        id: newId(),
        userId: deptManagerId,
        event: 'ticket.escalation_risk',
        ticketId: t.id,
        title: `High escalation risk on ticket #${t.number}`,
        body: `${t.subject} has an AI escalation risk of ${riskScore}%.`,
        link: `/agent/tickets/${t.id}`,
      });
    }

    if (rnd() < 0.08 && levels.length > 1) {
      await repos.tickets.addEscalation({
        id: newId(),
        ticketId: t.id,
        fromLevelId: levels[0].id,
        toLevelId: levels[1].id,
        reason: 'Technical tier 2 investigation',
        auto: rnd() < 0.5,
      });
    }
  }

  await prisma.$disconnect();

  console.log(`\n======================================================`);
  console.log(`Enterprise Seed Complete:`);
  console.log(`  - 5 Active Departments: IT, Billing, Operations, Customer Success, Security`);
  console.log(`  - 16 Realistic Users (CX Admin, 4 Managers, 6 Agents, 5 Customers)`);
  console.log(`  - 6 Showcase Tickets across all departments with multi-turn transcripts & AI risk analyses`);
  console.log(`  - ${historyCount} 30-Day Historical Tickets populated in metrics & analytics`);
  console.log(`\nDemo Credentials (Password: ChangeMe-12345):`);
  console.log(`  - CX Director / Admin: admin@demo-retail.local (David Kim)`);
  console.log(`  - Escalations Lead / IT Head: supervisor@demo-retail.local (Elena Vance)`);
  console.log(`  - Billing Manager: manager.billing@demo-retail.local (Rachel Adams)`);
  console.log(`  - Retail Ops Manager: manager.ops@demo-retail.local (Carlos Mendez)`);
  console.log(`  - Customer Success Lead: manager.cs@demo-retail.local (Jessica Taylor)`);
  console.log(`  - Tier 1 Incident Agent: agent@demo-retail.local (Marcus Brody)`);
  console.log(`  - Tier 2 Systems Engineer: agent2@demo-retail.local (Sarah Chen)`);
  console.log(`  - Accounts Specialist: agent.billing@demo-retail.local (Vikram Patel)`);
  console.log(`  - POS Hardware Specialist: agent.ops@demo-retail.local (James Wilson)`);
  console.log(`  - Success Specialist: agent.cs@demo-retail.local (Maya Lin)`);
  console.log(`  - Security & Compliance: agent.sec@demo-retail.local (Liam Torres)`);
  console.log(`  - TechCorp Enterprise: customer@demo-retail.local (Alex Morgan)`);
  console.log(`  - Metro Retail Stores: customer2@demo-retail.local (Sophia Martinez)`);
  console.log(`  - QuantumPay Global: customer.fintech@demo-retail.local (Daniel Wu)`);
  console.log(`  - SwiftLine Freight: customer.logistics@demo-retail.local (Emma Watson)`);
  console.log(`  - Apex Department Stores: customer.retail@demo-retail.local (Priya Sharma)`);
  console.log(`======================================================\n`);
}

main().finally(() => store.disconnect());
