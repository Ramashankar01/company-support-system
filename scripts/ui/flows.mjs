/**
 * End-to-end interaction checks that a static page audit cannot do: real clicks, keyboard use, several tabs, expired sessions.
 *
 *   node scripts/ui/flows.mjs [--no-build] [--keep]
 * Runs against the isolated test stack (copy of the dev database, API :4300, web :3300), never your dev servers.
 * Output: ui-audit/flows-report.md. Exit code 1 if any check fails.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startStack } from './stack.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const OUT = join(ROOT, 'ui-audit');
const args = process.argv.slice(2);
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => { try { readFileSync(p); return true; } catch { return false; } });
const PASSWORD = 'ChangeMe-12345';
const WHO = {
  customer: { tenant: 'demo-retail', email: 'customer@demo-retail.local' },
  agent: { tenant: 'demo-retail', email: 'agent@demo-retail.local' },
  admin: { tenant: 'demo-retail', email: 'admin@demo-retail.local' },
};
const results = [];
let stack, browser;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function check(name, fn) {
  const t0 = Date.now();
  try { await fn(); results.push({ name, ok: true, ms: Date.now() - t0 }); console.log(`PASS  ${name}`); }
  catch (e) { results.push({ name, ok: false, ms: Date.now() - t0, err: String(e.message ?? e).split('\n').slice(0, 3).join(' | ') }); console.log(`FAIL  ${name}\n      ${String(e.message ?? e).split('\n')[0]}`); }
}

async function apiToken(who) {
  const r = await fetch(`${stack.apiUrl}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-token-transport': 'body' }, body: JSON.stringify({ email: who.email, password: PASSWORD, tenant: who.tenant }) });
  return (await r.json()).data.accessToken;
}
async function apiCall(token, method, path, body) {
  const r = await fetch(`${stack.apiUrl}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function newPage(viewport = { width: 1440, height: 900 }, ctx) {
  const context = ctx ?? await browser.newContext({ viewport, locale: 'en-US' });
  const page = await context.newPage();
  page.setDefaultTimeout(12_000);
  return { context, page };
}
async function loginUI(page, role) {
  const who = WHO[role];
  await page.goto(`${stack.webUrl}/login`);
  await page.fill('#tenant', who.tenant); await page.fill('#email', who.email); await page.fill('#password', PASSWORD);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login')), page.click('button.primary:has-text("Sign in")')]);
}
const toast = (page, re) => page.locator('.toast', { hasText: re }).first();

async function main() {
  mkdirSync(OUT, { recursive: true });
  stack = await startStack({ build: !args.includes('--no-build') });
  browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const state = {};

  /* ---------------------------------------------------------------- sign in */
  await check('login: wrong password shows an alert and stays on the page', async () => {
    const { context, page } = await newPage();
    await page.goto(`${stack.webUrl}/login`);
    await page.fill('#tenant', 'demo-retail'); await page.fill('#email', WHO.customer.email); await page.fill('#password', 'not-the-password');
    await page.click('button.primary:has-text("Sign in")');
    await page.locator('.alert.err').waitFor();
    assert(new URL(page.url()).pathname === '/login', 'left the login page');
    await context.close();
  });
  await check('login: password show/hide toggle works', async () => {
    const { context, page } = await newPage();
    await page.goto(`${stack.webUrl}/login`);
    await page.fill('#password', 'abc');
    assert(await page.getAttribute('#password', 'type') === 'password', 'starts hidden');
    await page.click('button[aria-label="Show password"]');
    assert(await page.getAttribute('#password', 'type') === 'text', 'did not reveal');
    await context.close();
  });
  await check('login: "session ended" banner appears for ?expired=1', async () => {
    const { context, page } = await newPage();
    await page.goto(`${stack.webUrl}/login?expired=1`);
    await page.getByText(/session ended/i).waitFor();
    await context.close();
  });
  await check('login: ?next= is honoured when allowed and an off-site path is ignored', async () => {
    let c = await newPage();
    await c.page.goto(`${stack.webUrl}/login?next=/customer/tickets/new`);
    await c.page.fill('#tenant', 'demo-retail'); await c.page.fill('#email', WHO.customer.email); await c.page.fill('#password', PASSWORD);
    await Promise.all([c.page.waitForURL(/\/customer\/tickets\/new/), c.page.click('button.primary:has-text("Sign in")')]);
    await c.context.close();
    c = await newPage();
    await c.page.goto(`${stack.webUrl}/login?next=//evil.example/x`);
    await c.page.fill('#tenant', 'demo-retail'); await c.page.fill('#email', WHO.customer.email); await c.page.fill('#password', PASSWORD);
    await c.page.click('button.primary:has-text("Sign in")');
    await c.page.waitForURL((u) => u.pathname === '/customer');
    assert(new URL(c.page.url()).host.startsWith('localhost'), 'left the site');
    await c.context.close();
  });
  await check('login: a deep link while signed out returns there after sign-in', async () => {
    const { context, page } = await newPage();
    await page.goto(`${stack.webUrl}/kb`);
    await page.waitForURL(/\/login\?next=%2Fkb/);
    await page.fill('#tenant', 'demo-retail'); await page.fill('#email', WHO.customer.email); await page.fill('#password', PASSWORD);
    await Promise.all([page.waitForURL((u) => u.pathname === '/kb'), page.click('button.primary:has-text("Sign in")')]);
    await context.close();
  });

  /* ---------------------------------------------------------------- customer creates a ticket and replies */
  const customer = await newPage();
  await loginUI(customer.page, 'customer');
  state.subject = `Flow test ${Date.now()}`;
  await check('customer: creates a ticket and lands on it', async () => {
    const p = customer.page;
    await p.goto(`${stack.webUrl}/customer/tickets/new`);
    await p.fill('#subj', state.subject); await p.fill('#desc', 'The kiosk screen is frozen since this morning.');
    await Promise.all([p.waitForURL(/\/customer\/tickets\/[0-9a-f-]{36}/), p.click('button:has-text("Submit ticket")')]);
    state.ticketUrl = p.url();
    await p.getByRole('heading', { level: 1, name: state.subject }).waitFor();
    await p.getByText('The kiosk screen is frozen').waitFor();
  });
  await check('customer: a disallowed attachment is refused with a message, an allowed one is listed', async () => {
    const p = customer.page;
    await p.setInputFiles('input[type=file]', { name: 'virus.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') });
    await toast(p, /not allowed/i).waitFor();
    await p.setInputFiles('input[type=file]', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes') });
    await p.getByText('notes.txt').first().waitFor();
  });
  await check('customer: Ctrl+Enter sends the reply and clears the box', async () => {
    const p = customer.page;
    await p.fill('#reply', 'Here is more detail: it shows a blue screen.');
    await p.press('#reply', 'Control+Enter');
    await toast(p, /reply sent/i).waitFor();
    await p.locator('.msg .body', { hasText: 'blue screen' }).waitFor();
    assert((await p.inputValue('#reply')) === '', 'reply box not cleared');
    await p.getByRole('link', { name: /notes\.txt|download/i }).count(); // attachment chip is a button; presence checked below
    await p.locator('.file', { hasText: 'notes.txt' }).first().waitFor();
  });

  /* ---------------------------------------------------------------- agent works the ticket */
  const agent = await newPage();
  await loginUI(agent.page, 'agent');
  await check('agent: queue shows tiles, the new ticket is found by search, assignee shows names not "Assigned"', async () => {
    const p = agent.page;
    await p.goto(`${stack.webUrl}/agent`);
    await p.locator('.viz-tile').first().waitFor();
    await p.fill('input[aria-label="Search tickets"]', state.subject);
    await p.getByRole('link', { name: state.subject }).waitFor();
    const text = await p.locator('table').innerText();
    assert(!/\bAssigned\b(?!\s*to)/.test(text.replace(/Assigned to me/g, '')) || /Unassigned/.test(text), 'unexpected bare "Assigned" label');
  });
  await check('agent: saving properties sends exactly one PATCH and shows the new status', async () => {
    const p = agent.page;
    await p.getByRole('link', { name: state.subject }).click();
    await p.getByRole('heading', { level: 1, name: state.subject }).waitFor();
    let patches = 0;
    p.on('request', (r) => { if (r.method() === 'PATCH' && /\/api\/v1\/tickets\/[0-9a-f-]{36}$/.test(new URL(r.url()).pathname)) patches++; });
    const save = p.getByRole('button', { name: 'Save changes' });
    assert(await save.isDisabled(), 'Save should be disabled until something changes');
    const options = await p.locator('#st option').allInnerTexts();
    const target = options.find((o) => /in progress/i.test(o)) ?? options[1];
    await p.selectOption('#st', { label: target });
    await p.selectOption('#pr', { index: 0 });
    await p.selectOption('#pr', { index: 1 });
    assert(patches === 0, 'a PATCH was sent before Save was pressed');
    await save.click();
    await toast(p, /ticket updated/i).waitFor();
    await p.locator('.ticket-title .badge', { hasText: target }).first().waitFor();
    await sleep(300);
    assert(patches === 1, `expected 1 PATCH, saw ${patches}`);
  });
  await check('agent: an internal note is marked and hidden from the customer; customer sees the agent’s name', async () => {
    const p = agent.page;
    await p.getByRole('tab', { name: /internal note/i }).click();
    await p.fill('#reply', 'INTERNAL-ONLY refund approval needed from finance');
    await p.getByRole('button', { name: 'Add note' }).click();
    await p.locator('.msg.internal', { hasText: 'INTERNAL-ONLY' }).waitFor();
    await p.getByRole('tab', { name: /reply to customer/i }).click();
    await p.fill('#reply', 'We are looking into this now.');
    await p.getByRole('button', { name: 'Send reply' }).click();
    await p.locator('.msg .body', { hasText: 'looking into this now' }).waitFor();
    const c = customer.page;
    await c.goto(state.ticketUrl);
    await c.locator('.msg .body', { hasText: 'looking into this now' }).waitFor();
    const body = await c.locator('.thread').innerText();
    assert(!body.includes('INTERNAL-ONLY'), 'customer can see the internal note');
    assert(/Demo Agent/.test(body), 'customer sees no agent name (shows a generic label instead)');
  });
  await check('agent: closing a ticket asks for confirmation first', async () => {
    const p = agent.page;
    const options = await p.locator('#st option').allInnerTexts();
    const closed = options.find((o) => /^closed$/i.test(o.trim()));
    assert(closed, 'no "Closed" status in this tenant');
    await p.selectOption('#st', { label: closed });
    await p.getByRole('button', { name: 'Save changes' }).click();
    const dlg = p.getByRole('dialog', { name: /close this ticket/i });
    await dlg.waitFor();
    await dlg.getByRole('button', { name: 'Cancel' }).click();
    await dlg.waitFor({ state: 'detached' });
    await p.getByRole('button', { name: 'Discard' }).click();
  });

  /* ---------------------------------------------------------------- shell, keyboard, theme, mobile */
  const admin = await newPage();
  await loginUI(admin.page, 'admin');
  await check('shell: skip link is the first tab stop and moves focus to the content', async () => {
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin`);
    await p.waitForSelector('main#main');
    await p.evaluate(() => document.body.focus());
    await p.keyboard.press('Tab');
    assert(await p.evaluate(() => document.activeElement?.textContent?.trim()) === 'Skip to content', 'first Tab stop is not the skip link');
    await p.keyboard.press('Enter');
    assert(await p.evaluate(() => document.activeElement?.id) === 'main', 'focus did not move to main');
  });
  await check('shell: every page sets its own title', async () => {
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin/users`);
    await p.getByRole('heading', { level: 1 }).waitFor();
    assert(/users/i.test(await p.title()), `title was "${await p.title()}"`);
  });
  await check('command palette: Ctrl+K opens, filters, Enter navigates, Esc closes', async () => {
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin`);
    await p.waitForSelector('.topbar');
    await p.keyboard.press('Control+k');
    await p.locator('.cmdk-panel input').waitFor();
    await p.keyboard.type('analytic');
    await p.keyboard.press('Enter');
    await p.waitForURL(/\/admin\/analytics/);
    await p.keyboard.press('Control+k');
    await p.locator('.cmdk-panel').waitFor();
    await p.keyboard.press('Escape');
    await p.locator('.cmdk-panel').waitFor({ state: 'detached' });
  });
  await check('theme: toggle cycles light/dark, persists across reload, changes the real background', async () => {
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin`);
    await p.waitForSelector('.topbar');
    const bg = () => p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const theme = () => p.evaluate(() => document.documentElement.getAttribute('data-theme'));
    await p.evaluate(() => { try { localStorage.removeItem('theme'); } catch {} });
    await p.reload(); await p.waitForSelector('.topbar');
    const btn = p.locator('button[aria-label^="Theme"]');
    await btn.click(); assert(await theme() === 'light', 'first click should force light');
    const light = await bg();
    await btn.click(); assert(await theme() === 'dark', 'second click should force dark');
    const dark = await bg();
    assert(light !== dark, 'background did not change');
    await p.reload(); await p.waitForSelector('.topbar');
    assert(await theme() === 'dark', 'choice not remembered');
    await p.locator('button[aria-label^="Theme"]').click(); // back to system
    assert(await theme() === null, 'third click should return to system');
  });
  await check('modal: focus stays inside while open, Escape closes and focus returns to the opener', async () => {
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin/users`);
    const opener = p.getByRole('button', { name: /add user|new user|invite/i }).first();
    await opener.waitFor();
    await opener.focus();
    await opener.click();
    const dlg = p.getByRole('dialog');
    await dlg.waitFor();
    for (let i = 0; i < 14; i++) {
      await p.keyboard.press(i % 5 === 4 ? 'Shift+Tab' : 'Tab');
      assert(await p.evaluate(() => !!document.activeElement?.closest('[role=dialog]')), `focus escaped the dialog on step ${i + 1}`);
    }
    await p.keyboard.press('Escape');
    await dlg.waitFor({ state: 'detached' });
    assert(await opener.evaluate((el) => el === document.activeElement), 'focus did not return to the button that opened the dialog');
  });
  await check('branding: a saved brand colour recolours the app, and an unreadable colour is refused by the API', async () => {
    const token = await apiToken(WHO.admin);
    const bad = await apiCall(token, 'PUT', '/settings', { branding: { primaryColor: 'red' } });
    assert(bad.status === 400, `API accepted a non-hex colour (${bad.status})`);
    const ok = await apiCall(token, 'PUT', '/settings', { branding: { primaryColor: '#0b6e4f' } });
    assert(ok.status === 200, 'API refused a valid colour');
    const p = admin.page;
    await p.goto(`${stack.webUrl}/admin`); await p.waitForSelector('.topbar');
    const v = await p.evaluate(() => document.documentElement.style.getPropertyValue('--brand-base'));
    assert(v.trim() === '#0b6e4f', `--brand-base was "${v}"`);
    const btn = await p.evaluate(() => { const b = document.querySelector('.btn.primary'); return b ? getComputedStyle(b).backgroundColor : ''; });
    if (btn) assert(btn.includes('11, 110, 79') || btn.includes('0b6e4f'), `primary button colour was ${btn}`);
    await apiCall(token, 'PUT', '/settings', { branding: { primaryColor: null } }); // restore default for later checks
  });
  await check('access guard: a customer typing an admin URL gets a clear message and no API errors', async () => {
    const p = customer.page;
    const calls = [];
    p.on('response', (r) => { if (r.url().includes('/api/v1/admin/')) calls.push(`${r.status()} ${r.url()}`); });
    await p.goto(`${stack.webUrl}/admin/users`);
    await p.getByText(/don.t have access/i).waitFor();
    await p.locator('.sidebar').waitFor({ state: 'attached' });
    assert(calls.length === 0, `the page still called the admin API: ${calls.join(', ')}`);
  });
  await check('not found: an unknown address shows "Page not found" inside the app, not a placeholder', async () => {
    const p = customer.page;
    await p.goto(`${stack.webUrl}/definitely/not/a/page`);
    await p.getByRole('heading', { name: /page not found/i }).waitFor();
    assert(!(await p.getByText(/later phase/i).count()), 'old placeholder text is back');
  });

  /* ---------------------------------------------------------------- mobile */
  await check('mobile: menu opens as a drawer, Escape closes it, choosing a link closes it, no sideways scroll', async () => {
    const { context, page: p } = await newPage({ width: 390, height: 844 });
    await loginUI(p, 'customer');
    await p.waitForSelector('.topbar');
    const hidden = () => p.evaluate(() => getComputedStyle(document.querySelector('.sidebar')).visibility === 'hidden');
    assert(await hidden(), 'sidebar should be hidden on a phone');
    await p.getByRole('button', { name: 'Open menu' }).click();
    assert(!(await hidden()), 'drawer did not open');
    await p.keyboard.press('Escape');
    await p.waitForFunction(() => getComputedStyle(document.querySelector('.sidebar')).visibility === 'hidden');
    await p.getByRole('button', { name: 'Open menu' }).click();
    await p.locator('.sidebar nav a', { hasText: 'Help centre' }).click();
    await p.waitForURL(/\/kb/);
    await p.waitForFunction(() => getComputedStyle(document.querySelector('.sidebar')).visibility === 'hidden');
    const overflow = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    assert(overflow <= 1, `page scrolls sideways by ${overflow}px`);
    await context.close();
  });
  await check('mobile: ticket list turns into cards (labels beside values) instead of a cramped table', async () => {
    const { context, page: p } = await newPage({ width: 390, height: 844 });
    await loginUI(p, 'agent');
    await p.goto(`${stack.webUrl}/agent`);
    await p.locator('table.rtable tbody tr td.cell-title a').first().waitFor(); // a real row, not a loading placeholder
    const display = await p.evaluate(() => getComputedStyle(document.querySelector('table.rtable tbody tr')).display);
    assert(display === 'block', `rows are display:${display}`);
    const labelled = await p.locator('table.rtable td[data-label]').count();
    assert(labelled > 0, 'cells have no data-label');
    await context.close();
  });

  /* ---------------------------------------------------------------- session handling */
  await check('session: when the server ends the session the app returns to sign-in with a message', async () => {
    const { context, page: p } = await newPage();
    await loginUI(p, 'customer');
    await p.goto(`${stack.webUrl}/customer`);
    await p.locator('table.rtable').waitFor();
    await p.route('**/api/v1/**', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unauthorized', message: 'Invalid token' } }) }));
    await p.getByRole('button', { name: /refresh the list/i }).click();
    await p.waitForURL(/\/login.*expired=1/);
    await p.getByText(/session ended/i).waitFor();
    await context.close();
  });
  await check('session: several tabs opening at once all stay signed in (refresh tokens rotate safely)', async () => {
    const { context, page: first } = await newPage();
    await loginUI(first, 'customer');
    for (let round = 0; round < 3; round++) {
      const pages = await Promise.all([context.newPage(), context.newPage(), context.newPage()]);
      await Promise.all(pages.map((pg) => pg.goto(`${stack.webUrl}/customer`)));
      for (const pg of pages) {
        await pg.getByRole('heading', { level: 1, name: 'My tickets' }).waitFor({ timeout: 15_000 }).catch(() => { throw new Error(`a tab was signed out in round ${round + 1} (now at ${new URL(pg.url()).pathname})`); });
      }
      await Promise.all(pages.map((pg) => pg.close()));
    }
    await context.close();
  });

  /* ---------------------------------------------------------------- knowledge base */
  await check('help centre: an article containing line-separator characters renders and the page stays responsive', async () => {
    const token = await apiToken(WHO.admin);
    const created = await apiCall(token, 'POST', '/admin/kb/articles', { title: `Freeze test ${Date.now()}`, body: '## Heading\u2028more\n\n# Title\rbody\n\n- item\u2029- other', visibility: 'public' });
    assert(created.status === 201, `could not create the article (${created.status})`);
    const id = created.body.data.id;
    await apiCall(token, 'POST', `/admin/kb/articles/${id}/publish`, {});
    const slug = (await apiCall(token, 'GET', `/admin/kb/articles/${id}`)).body.data.slug;
    const p = customer.page;
    await p.goto(`${stack.webUrl}/kb/${slug}`);
    await p.getByRole('heading', { level: 1 }).first().waitFor({ timeout: 10_000 });
    const alive = await Promise.race([p.evaluate(() => 'alive'), sleep(5000).then(() => 'frozen')]);
    assert(alive === 'alive', 'the tab stopped responding');
  });

  await browser.close();
  stack.stop();

  const failed = results.filter((r) => !r.ok);
  let md = `# UI flow checks\n\n${results.length - failed.length} of ${results.length} passed.\n\n| | Check | Time | Detail |\n|---|---|---|---|\n`;
  for (const r of results) md += `| ${r.ok ? 'PASS' : '**FAIL**'} | ${r.name} | ${(r.ms / 1000).toFixed(1)} s | ${r.err ?? ''} |\n`;
  writeFileSync(join(OUT, 'flows-report.md'), md);
  console.log(`\n${results.length - failed.length}/${results.length} passed. Report: ${join(OUT, 'flows-report.md')}`);
  process.exit(failed.length ? 1 : 0);
}
main().catch(async (e) => { console.error(e); try { await browser?.close(); stack?.stop(); } catch { /* ignore */ } process.exit(2); });
