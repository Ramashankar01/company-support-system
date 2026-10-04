/**
 * Visits every URL of the web app as every role, at desktop and phone size, and records bugs:
 * console errors, failed requests, uncaught exceptions, horizontal overflow, accessibility violations (axe-core), text such as
 * "undefined"/"NaN", pages stuck loading, raw permission errors, missing headings/titles, small touch targets. Saves screenshots.
 *
 *   node scripts/ui/audit.mjs [--no-build] [--roles customer,agent] [--out ui-audit] [--keep]
 * Output: ui-audit/report.md, ui-audit/report.json, ui-audit/shots/<role>/<page>-<desktop|phone>.png  (with --scheme dark: report-dark.md, shots-dark/)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { startStack } from './stack.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };
const OUT = resolve(ROOT, opt('out', 'ui-audit'));
// --scheme dark runs the whole audit with the browser asking for the dark theme (contrast problems hide there)
const SCHEME = opt('scheme', 'light') === 'dark' ? 'dark' : 'light';
const SUFFIX = SCHEME === 'dark' ? '-dark' : '';
const EDGE = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find((p) => { try { readFileSync(p); return true; } catch { return false; } });
const AXE = readFileSync(join(ROOT, 'node_modules/axe-core/axe.min.js'), 'utf8');
const PASSWORD = 'ChangeMe-12345';

const ROLES = {
  customer: { tenant: 'demo-retail', email: 'customer@demo-retail.local' },
  agent: { tenant: 'demo-retail', email: 'agent@demo-retail.local' },
  admin: { tenant: 'demo-retail', email: 'admin@demo-retail.local' },
  super: { tenant: '', email: 'superadmin@platform.local' },
};

/** [path, who should see real content]. Everyone else should get a clear "no access" screen or be redirected. */
// Who may open what follows the demo roles' real permissions (packages/db/src/seed.ts): the demo agent can list users, departments and the hierarchy
// but it cannot create tickets, and the customer portal pages need tickets.view_own (which the demo agent does not hold).
const ROUTES = [
  ['/', 'all'], ['/customer', 'customer,admin'], ['/customer/tickets/new', 'customer,admin'], ['/customer/tickets/:own', 'customer,admin'],
  ['/agent', 'agent,admin'], ['/agent/tickets/new', 'admin'], ['/agent/tickets/:any', 'agent,admin'],
  ['/admin', 'admin,agent'], ['/admin/settings', 'admin'], ['/admin/users', 'admin,agent'], ['/admin/roles', 'admin'], ['/admin/departments', 'admin,agent'], ['/admin/hierarchy', 'admin,agent'],
  ['/admin/ticket-settings', 'admin'], ['/admin/automation', 'admin'], ['/admin/ai', 'admin'], ['/admin/kb', 'admin'], ['/admin/kb/new', 'admin'],
  ['/admin/kb/:article', 'admin'], ['/admin/notifications', 'admin'], ['/admin/analytics', 'admin'], ['/admin/login-history', 'admin'],
  ['/kb', 'customer,agent,admin'], ['/kb/:slug', 'customer,agent,admin'], ['/notifications', 'customer,agent,admin'], ['/security', 'all'],
  ['/super-admin', 'super'], ['/super-admin/tenants', 'super'], ['/manager', 'admin'], ['/agent/placeholder-module', 'none'], ['/this-page-does-not-exist', 'none'],
];
const SKIP_ANON = new Set(['/', '/login']);

const findings = [];
const pages = [];
const add = (f) => findings.push(f);

async function api(base, path, token) {
  const r = await fetch(`${base}/api/v1${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  return r.json();
}
async function tokenFor(base, who) {
  const r = await fetch(`${base}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-token-transport': 'body' }, body: JSON.stringify({ email: who.email, password: PASSWORD, tenant: who.tenant || undefined }) });
  return (await r.json()).data?.accessToken;
}

async function resolveIds(base) {
  const ids = {};
  const customer = await tokenFor(base, ROLES.customer), agent = await tokenFor(base, ROLES.agent), admin = await tokenFor(base, ROLES.admin);
  ids.own = (await api(base, '/tickets?limit=1', customer)).data?.[0]?.id;
  ids.any = (await api(base, '/tickets?limit=1', agent)).data?.[0]?.id;
  ids.slug = (await api(base, '/kb/articles?limit=1', customer)).data?.[0]?.slug;
  ids.article = (await api(base, '/admin/kb/articles?limit=1', admin)).data?.[0]?.id;
  return ids;
}

const slugOf = (p) => p.replace(/^\//, '').replace(/[/:]+/g, '_') || 'home';

async function collect(page) {
  const buf = { console: [], errors: [], failed: [], bad: [] };
  const onConsole = (m) => { if (['error', 'warning'].includes(m.type())) buf.console.push(`${m.type()}: ${m.text().slice(0, 300)}`); };
  const onErr = (e) => buf.errors.push(String(e.message ?? e).slice(0, 300));
  const onResp = (r) => { const s = r.status(); if (s >= 400) buf.bad.push({ status: s, url: r.url().replace(/^https?:\/\/[^/]+/, '') }); };
  // an aborted request is a cancelled prefetch or a superseded fetch: normal when navigating, not a bug
  const onFail = (r) => { if (r.failure()?.errorText === 'net::ERR_ABORTED') return; buf.failed.push(`${r.method()} ${r.url().replace(/^https?:\/\/[^/]+/, '')} (${r.failure()?.errorText})`); };
  page.on('console', onConsole); page.on('pageerror', onErr); page.on('response', onResp); page.on('requestfailed', onFail);
  return { buf, stop: () => { page.off('console', onConsole); page.off('pageerror', onErr); page.off('response', onResp); page.off('requestfailed', onFail); } };
}

async function inspect(page, vp) {
  return page.evaluate((vp) => {
    const out = {};
    const doc = document.documentElement;
    out.title = document.title;
    out.h1 = [...document.querySelectorAll('h1')].map((h) => h.textContent.trim().slice(0, 80));
    out.text = document.body.innerText;
    // horizontal overflow: anything poking past the viewport that is not inside a scroll container
    const w = doc.clientWidth;
    out.overflowPx = Math.max(0, doc.scrollWidth - w);
    const clipped = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
    out.offenders = [...document.querySelectorAll('body *')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && !clipped(el); })
      .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''} "${(el.textContent || '').trim().slice(0, 30)}" right=${Math.round(el.getBoundingClientRect().right)}`);
    out.landmarks = { main: !!document.querySelector('main, [role=main]'), nav: !!document.querySelector('nav') };
    out.imagesNoAlt = [...document.querySelectorAll('img:not([alt])')].length;
    out.loadingText = /(^|\n)Loading…/.test(document.body.innerText) || !!document.querySelector('[aria-busy="true"], .skeleton, .spinner, .splash');
    out.htmlLang = document.documentElement.lang;
    // the tappable area of a checkbox, radio or file input is its label
    const target = (el) => (el.matches('input[type=checkbox], input[type=radio], input[type=file]') ? el.closest('label') ?? el : el);
    const interactive = [...new Set([...document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button]')].map(target))].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });
    // inline links inside running text are exempt (WCAG 2.5.8), as is the skip link
    out.smallTargets = vp === 'phone' ? interactive.filter((el) => {
      if (el.matches('a') && (el.closest('p, li, .md, .sub, .field-hint, .muted') || el.classList.contains('skip'))) return false;
      const r = el.getBoundingClientRect(); return r.height < 36 || r.width < 36;
    }).length : 0;
    out.interactive = interactive.length;
    return out;
  }, vp);
}

async function axeRun(page) {
  try {
    await page.evaluate(AXE);
    return await page.evaluate(async () => {
      const r = await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } });
      return r.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, sample: v.nodes[0]?.html?.slice(0, 160), target: v.nodes[0]?.target?.join(' ') }));
    });
  } catch (e) { return [{ id: 'axe-failed', impact: 'minor', help: String(e).slice(0, 100), nodes: 0 }]; }
}

async function visit(page, role, route, who, url, vp, ids) {
  const path = route.replace(':own', ids.own).replace(':any', ids.any).replace(':slug', ids.slug).replace(':article', ids.article);
  if (path.includes('undefined')) { add({ role, route, vp, sev: 'info', kind: 'skipped', msg: 'no sample data for this route' }); return; }
  const c = await collect(page);
  const t0 = Date.now();
  let resp;
  try { resp = await page.goto(url + path, { waitUntil: 'domcontentloaded', timeout: 30_000 }); } catch (e) { add({ role, route, vp, sev: 'high', kind: 'navigation', msg: String(e).slice(0, 160) }); c.stop(); return; }
  try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch { /* long polling pages */ }
  await page.waitForTimeout(700);
  const loadMs = Date.now() - t0;
  const info = await inspect(page, vp);
  const shot = join(`shots${SUFFIX}`, role, `${slugOf(route)}-${vp}.png`);
  mkdirSync(join(OUT, `shots${SUFFIX}`, role), { recursive: true });
  await page.screenshot({ path: join(OUT, shot), fullPage: true }).catch(() => undefined);
  const axe = await axeRun(page);
  c.stop();

  const finalPath = new URL(page.url()).pathname;
  const allowed = who === 'all' || who.split(',').map((x) => x.replace('?', '')).includes(role);
  const text = info.text;
  const rawForbidden = /Missing permission|requires a tenant account|Forbidden|Not found|Route not found/i.test(text) && !/Access denied|don.t have access|Page not found/i.test(text);
  const outcome = finalPath.startsWith('/login') ? 'redirected-to-login' : rawForbidden ? 'raw-error' : /Access denied|don.t have access|Page not found/i.test(text) ? 'denied-screen' : 'content';

  const rec = { role, route, path, vp, status: resp?.status(), finalPath, outcome, allowed, loadMs, title: info.title, h1: info.h1, shot, interactive: info.interactive };
  pages.push(rec);
  const F = (sev, kind, msg, extra = {}) => add({ role, route, path, vp, sev, kind, msg, shot, ...extra });

  if (c.buf.errors.length) F('high', 'js-exception', c.buf.errors.join(' | '));
  const consoleErrors = c.buf.console.filter((m) => !/Download the React DevTools|Failed to load resource.*(401|403|404)/i.test(m));
  if (consoleErrors.length) F('medium', 'console', consoleErrors.slice(0, 3).join(' | '));
  for (const b of c.buf.bad) {
    if (b.status === 401 && /auth\/refresh/.test(b.url) && (role === 'anon')) continue;
    const expected = !allowed && (b.status === 403 || b.status === 404);
    F(b.status >= 500 ? 'high' : expected ? 'low' : 'medium', 'http', `${b.status} ${b.url}${expected ? ' (request made by a page this role should not see)' : ''}`);
  }
  if (c.buf.failed.length) F('medium', 'request-failed', c.buf.failed.slice(0, 3).join(' | '));
  if (/\bundefined\b|\bNaN\b|\[object Object\]|Invalid Date/.test(text)) F('high', 'bad-text', `page text contains: ${(text.match(/.{0,30}(undefined|NaN|\[object Object\]|Invalid Date).{0,30}/) ?? [''])[0].replace(/\s+/g, ' ')}`);
  if (info.loadingText) F('high', 'stuck-loading', 'still shows "Loading…" after the page settled');
  if (info.overflowPx > 1) F(vp === 'phone' ? 'medium' : 'low', 'overflow', `page scrolls sideways by ${info.overflowPx}px; offenders: ${info.offenders.join('; ')}`);
  if (info.h1.length !== 1 && outcome !== 'redirected-to-login' && finalPath !== '/') F('low', 'a11y-structure', `${info.h1.length} <h1> elements on the page (want exactly one)`);
  if (!info.htmlLang) F('medium', 'a11y', 'document has no lang attribute');
  if (!info.landmarks.main) F('low', 'a11y-structure', 'no <main> landmark');
  if (/^Support Platform$/.test(info.title)) F('low', 'title', 'generic page title (same for every page)');
  if (info.smallTargets > 0) F('low', 'touch-target', `${info.smallTargets} interactive elements smaller than 36px on a phone`);
  for (const v of axe) if (['critical', 'serious'].includes(v.impact)) F(v.impact === 'critical' ? 'high' : 'medium', 'a11y', `${v.id}: ${v.help} (${v.nodes} element${v.nodes > 1 ? 's' : ''}) e.g. ${v.target} ${v.sample ?? ''}`);
  else if (v.impact === 'moderate' && vp === 'desktop') F('low', 'a11y', `${v.id}: ${v.help} (${v.nodes})`);
  if (allowed && ['raw-error', 'redirected-to-login', 'denied-screen'].includes(outcome) && !(role === 'anon')) F('high', 'access', `should show content for ${role} but got: ${outcome} (${finalPath})`);
  if (!allowed && outcome === 'content' && route !== '/this-page-does-not-exist' && !info.h1.includes('Page not found')) F('medium', 'access', `${role} reached a page meant for ${who}: ${finalPath}`);
  if (!allowed && outcome === 'raw-error') F('medium', 'ux-permission', `${role} sees a raw API error instead of a clear "no access" screen`);
  if (loadMs > 4000) F('low', 'performance', `slow: ${loadMs} ms until network idle`);
}

async function login(page, url, role) {
  const who = ROLES[role];
  await page.goto(`${url}/login`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#email');
  if (who.tenant) await page.fill('#tenant', who.tenant);
  await page.fill('#email', who.email); await page.fill('#password', PASSWORD);
  const t0 = Date.now();
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 15_000 }), page.click('button:has-text("Sign in")')]);
  await page.waitForTimeout(800);
  return { landing: new URL(page.url()).pathname, ms: Date.now() - t0 };
}

async function main() {
  if (!EDGE) throw new Error('Microsoft Edge not found');
  mkdirSync(OUT, { recursive: true });
  const stack = await startStack({ build: !flag('no-build') });
  const browser = await chromium.launch({ executablePath: EDGE, headless: true });
  const roles = (opt('roles', 'anon,customer,agent,admin,super')).split(',');
  try {
    const ids = await resolveIds(stack.apiUrl);
    for (const role of roles) {
      console.log(`\n== ${role}`);
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', colorScheme: SCHEME });
      const page = await ctx.newPage();
      if (role !== 'anon') {
        const r = await login(page, stack.webUrl, role);
        console.log(`   signed in, landed on ${r.landing} in ${r.ms} ms`);
        pages.push({ role, route: '(login)', landing: r.landing, ms: r.ms });
        const expect = { customer: '/customer', agent: '/agent', admin: '/admin', super: '/super-admin' }[role];
        if (r.landing !== expect) add({ role, route: '/login', vp: 'desktop', sev: 'high', kind: 'login-redirect', msg: `landed on ${r.landing}, expected ${expect}` });
      }
      for (const vp of ['desktop', 'phone']) {
        await page.setViewportSize(vp === 'phone' ? { width: 390, height: 844 } : { width: 1440, height: 900 });
        for (const [route, who] of ROUTES) {
          if (role === 'anon') { if (!['/login', '/customer', '/admin', '/security', '/kb'].includes(route) && route !== '/') continue; }
          if (vp === 'phone' && !(who.includes(role) || who === 'all')) continue; // phone pass only for pages the role is meant to use
          await visit(page, role, route, who, stack.webUrl, vp, ids);
        }
        if (role === 'anon') await visit(page, role, '/login', 'all', stack.webUrl, vp, ids);
      }
      await ctx.close();
    }
  } finally {
    await browser.close();
    if (!flag('keep')) stack.stop();
  }

  const sevRank = { high: 0, medium: 1, low: 2, info: 3 };
  findings.sort((a, b) => sevRank[a.sev] - sevRank[b.sev] || (a.route + a.role).localeCompare(b.route + b.role));
  writeFileSync(join(OUT, `report${SUFFIX}.json`), JSON.stringify({ findings, pages }, null, 1));
  const by = (s) => findings.filter((f) => f.sev === s).length;
  let md = `# UI audit\n\n${pages.filter((p) => p.shot).length} page views. **${by('high')} high, ${by('medium')} medium, ${by('low')} low** findings.\n\n`;
  for (const sev of ['high', 'medium', 'low']) {
    const list = findings.filter((f) => f.sev === sev);
    if (!list.length) continue;
    md += `## ${sev.toUpperCase()} (${list.length})\n\n`;
    // collapse identical messages across viewports/roles
    const groups = new Map();
    for (const f of list) { const k = `${f.kind}|${f.route}|${f.msg}`; (groups.get(k) ?? groups.set(k, []).get(k)).push(f); }
    for (const [, g] of groups) md += `- **${g[0].kind}** \`${g[0].route}\` [${[...new Set(g.map((x) => `${x.role}/${x.vp}`))].join(', ')}]: ${g[0].msg}\n`;
    md += '\n';
  }
  writeFileSync(join(OUT, `report${SUFFIX}.md`), md);
  console.log(`\nDone: ${by('high')} high, ${by('medium')} medium, ${by('low')} low. See ${join(OUT, `report${SUFFIX}.md`)}`);
}
main().catch((e) => { console.error(e); process.exit(1); });
