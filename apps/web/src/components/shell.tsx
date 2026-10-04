'use client';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  BarChart3, BookOpen, Bot, Building2, CornerDownLeft, FileSearch, GitBranch, History, KeyRound, LayoutDashboard, Library, LogOut, Menu, Monitor, Moon, Palette,
  Plus, Search, ShieldCheck, SlidersHorizontal, Sun, Ticket, Users, Workflow, X, BellRing, type LucideIcon,
} from 'lucide-react';
import { useAuth } from '@/components/auth';
import { NotificationBell } from '@/components/notification-bell';
import { useTheme } from '@/lib/theme';
import type { Session } from '@/lib/api';

/* ------------------------------------------------------------------------------------------------ navigation model */

interface NavItem { href: string; label: string; icon: LucideIcon; keywords?: string }
interface NavGroup { label?: string; items: NavItem[] }

/** The menu is built from the signed-in user's permissions. Nothing here grants access: the API enforces every permission. */
export function buildNav(session: Session, can: (p: string) => boolean): NavGroup[] {
  const groups: NavGroup[] = [];
  const add = (label: string | undefined, items: (NavItem | false)[]) => { const list = items.filter(Boolean) as NavItem[]; if (list.length) groups.push({ label, items: list }); };

  const staff = can('tickets.view_all');
  const tickets: NavItem | false = staff ? { href: '/agent', label: 'Ticket queue', icon: Ticket, keywords: 'tickets inbox queue work' }
    : can('tickets.view_own') ? { href: '/customer', label: 'My tickets', icon: Ticket, keywords: 'tickets requests' } : false;
  const homeLabel = session.redirectTo === '/super-admin' ? 'Platform overview' : 'Dashboard';
  const homeIsTickets = tickets && tickets.href === session.redirectTo;

  add(undefined, [homeIsTickets ? false : { href: session.redirectTo, label: homeLabel, icon: LayoutDashboard, keywords: 'home overview' }, tickets]);
  add('Knowledge', [
    can('kb.read') && { href: '/kb', label: 'Help centre', icon: BookOpen, keywords: 'articles faq help' },
    can('kb.manage') && { href: '/admin/kb', label: 'Manage articles', icon: Library, keywords: 'knowledge base kb articles write' },
  ]);
  add('Insights', [
    can('reports.view') && { href: '/admin/analytics', label: 'Analytics', icon: BarChart3, keywords: 'reports charts sla' },
    can('audit.view') && { href: '/admin/login-history', label: 'Sign-in history', icon: History, keywords: 'audit login security' },
  ]);
  add('Configuration', [
    can('ticketconfig.manage') && { href: '/admin/ticket-settings', label: 'Ticket settings', icon: SlidersHorizontal, keywords: 'statuses priorities categories fields form' },
    (can('sla.manage') || can('routing.manage') || can('settings.manage')) && { href: '/admin/automation', label: 'SLA & routing', icon: Workflow, keywords: 'sla business hours routing rules escalation' },
    can('notifications.manage') && { href: '/admin/notifications', label: 'Notification rules', icon: BellRing, keywords: 'alerts templates' },
    can('ai.manage') && { href: '/admin/ai', label: 'AI assistant', icon: Bot, keywords: 'ai groq model' },
    can('settings.manage') && { href: '/admin/settings', label: 'Branding', icon: Palette, keywords: 'colour color theme logo settings' },
  ]);
  add('People & access', [
    can('users.view') && { href: '/admin/users', label: 'Users', icon: Users, keywords: 'people accounts staff customers' },
    can('roles.view') && { href: '/admin/roles', label: 'Roles', icon: ShieldCheck, keywords: 'permissions access' },
    can('departments.view') && { href: '/admin/departments', label: 'Departments', icon: Building2, keywords: 'teams' },
    can('hierarchy.view') && { href: '/admin/hierarchy', label: 'Hierarchy', icon: GitBranch, keywords: 'levels escalation chain' },
  ]);
  add('Platform', [can('tenants.view') && { href: '/super-admin/tenants', label: 'Tenants', icon: Building2, keywords: 'organisations organizations customers companies' }]);
  return groups;
}

const isActive = (path: string, href: string, home: string) => path === href || (href !== home && href !== '/' && path.startsWith(`${href}/`)) || (href === home && path === home);

/* ------------------------------------------------------------------------------------------------ sidebar */

export function Sidebar({ open, onClose }: { open: boolean; onClose(): void }) {
  const { session, can, logout } = useAuth();
  const path = usePathname();
  const router = useRouter();
  const ref = useRef<HTMLElement>(null);
  const groups = useMemo(() => (session ? buildNav(session, can) : []), [session, can]);

  // the drawer: Escape closes it, and focus moves into it while it is open
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLElement>('a')?.focus();
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [open, onClose]);

  if (!session) return null;
  const name = session.tenant?.name ?? 'Platform';
  const role = session.roles.map((r) => r.name).join(', ') || 'Platform admin';

  return (
    <>
      <div className={`scrim${open ? ' open' : ''}`} onClick={onClose} aria-hidden />
      <aside className={`sidebar${open ? ' open' : ''}`} ref={ref} aria-label="Sidebar">
        <div className="brand-row">
          <span className="logo" aria-hidden>{name[0]?.toUpperCase()}</span>
          <span className="name">{name}</span>
          <button className="ghost icon sm" style={{ marginLeft: 'auto' }} aria-label="Close menu" onClick={onClose} hidden={!open}><X size={18} aria-hidden /></button>
        </div>
        <nav className="nav" aria-label="Main">
          {groups.map((g, i) => (
            <div key={g.label ?? i}>
              {g.label && <p className="nav-label">{g.label}</p>}
              {g.items.map((n) => (
                <Link key={n.href} href={n.href} aria-current={isActive(path, n.href, session.redirectTo) ? 'page' : undefined}><n.icon size={18} aria-hidden />{n.label}</Link>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <div className="user-chip">
            <span className="avatar" aria-hidden>{session.user.name.split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')}</span>
            <div className="who"><b>{session.user.name}</b><span>{role}</span></div>
          </div>
          <nav className="nav" aria-label="Account" style={{ padding: 0 }}>
            <Link href="/security" aria-current={path === '/security' ? 'page' : undefined} style={{ margin: '1px 0' }}><KeyRound size={18} aria-hidden />Account security</Link>
            <button className="ghost" style={{ width: '100%', justifyContent: 'flex-start', gap: 11, padding: '0 10px', fontWeight: 550, color: 'var(--ink-2)' }}
              onClick={async () => { await logout(); router.replace('/login'); }}><LogOut size={18} aria-hidden style={{ color: 'var(--muted)' }} />Sign out</button>
          </nav>
        </div>
      </aside>
    </>
  );
}

/* ------------------------------------------------------------------------------------------------ top bar */

export function ThemeButton() {
  const { pref, cycle } = useTheme();
  const Icon = pref === 'dark' ? Moon : pref === 'light' ? Sun : Monitor;
  const next = pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system';
  return <button className="ghost icon" onClick={cycle} aria-label={`Theme: ${pref}. Switch to ${next}.`} title={`Theme: ${pref} (click for ${next})`}><Icon size={18} aria-hidden /></button>;
}

export function Topbar({ onMenu, onSearch, menuRef }: { onMenu(): void; onSearch(): void; menuRef?: React.Ref<HTMLButtonElement> }) {
  const { session, can } = useAuth();
  const newHref = can('tickets.create') ? (can('tickets.view_all') ? '/agent/tickets/new' : '/customer/tickets/new') : null;
  return (
    <header className="topbar" role="banner">
      <button ref={menuRef} className="ghost icon menu-btn" aria-label="Open menu" onClick={onMenu}><Menu size={20} aria-hidden /></button>
      <button className="search-trigger" onClick={onSearch} aria-label="Search or jump to…"><Search size={16} aria-hidden /><span className="lbl">Search or jump to…</span><kbd>Ctrl K</kbd></button>
      <div className="spacer" />
      {newHref && <Link href={newHref} className="btn primary sm" aria-label="New ticket"><Plus size={16} aria-hidden /><span className="lbl">New ticket</span></Link>}
      <ThemeButton />
      {session?.tenant && <NotificationBell />}
    </header>
  );
}

/* ------------------------------------------------------------------------------------------------ command palette */

interface Cmd { id: string; label: string; hint?: string; icon: LucideIcon; run(): void; keywords?: string }

export function CommandPalette({ onClose }: { onClose(): void }) {
  const { session, can, logout } = useAuth();
  const router = useRouter();
  const theme = useTheme();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const listId = useId();
  const inputRef = useRef<HTMLInputElement>(null);

  const go = useCallback((href: string) => { onClose(); router.push(href); }, [onClose, router]);
  const base = can('tickets.view_all') ? '/agent' : '/customer';

  const all = useMemo<Cmd[]>(() => {
    if (!session) return [];
    const cmds: Cmd[] = [];
    for (const g of buildNav(session, can)) for (const n of g.items) cmds.push({ id: n.href, label: n.label, hint: g.label ?? 'Go to', icon: n.icon, keywords: n.keywords, run: () => go(n.href) });
    if (can('tickets.create')) cmds.push({ id: 'new', label: 'Create a ticket', hint: 'Action', icon: Plus, keywords: 'new open request', run: () => go(`${base}/tickets/new`) });
    cmds.push({ id: 'security', label: 'Account security', hint: 'Account', icon: KeyRound, keywords: 'password mfa two-step sessions devices', run: () => go('/security') });
    cmds.push({ id: 'theme-light', label: 'Switch to light theme', hint: 'Theme', icon: Sun, run: () => { theme.set('light'); onClose(); } });
    cmds.push({ id: 'theme-dark', label: 'Switch to dark theme', hint: 'Theme', icon: Moon, run: () => { theme.set('dark'); onClose(); } });
    cmds.push({ id: 'theme-system', label: 'Match system theme', hint: 'Theme', icon: Monitor, run: () => { theme.set('system'); onClose(); } });
    cmds.push({ id: 'signout', label: 'Sign out', hint: 'Account', icon: LogOut, run: async () => { onClose(); await logout(); router.replace('/login'); } });
    return cmds;
  }, [session, can, go, base, theme, onClose, logout, router]);

  const term = q.trim().toLowerCase();
  const results = useMemo(() => {
    const hit = term ? all.filter((c) => `${c.label} ${c.keywords ?? ''} ${c.hint ?? ''}`.toLowerCase().includes(term)) : all;
    const extra: Cmd[] = term && can('tickets.view_own') ? [{ id: 'search', label: `Search tickets for “${q.trim()}”`, hint: 'Tickets', icon: FileSearch, run: () => go(`${base}?q=${encodeURIComponent(q.trim())}`) }] : [];
    return [...hit, ...extra].slice(0, 12);
  }, [all, term, q, can, go, base]);

  useEffect(() => setSel(0), [term]);
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const o = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = o; opener?.focus?.(); };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(results.length - 1, s + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); results[sel]?.run(); }
    else if (e.key === 'Tab') e.preventDefault(); // keep focus in the input; arrows move the selection
  };
  useEffect(() => { document.getElementById(`${listId}-${sel}`)?.scrollIntoView({ block: 'nearest' }); }, [sel, listId]);

  return (
    <div className="cmdk" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="cmdk-panel" role="dialog" aria-modal="true" aria-label="Search and jump to" onKeyDown={onKey}>
        <div className="cmdk-in">
          <Search size={18} aria-hidden />
          <input ref={inputRef} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type a page, action or ticket number…" role="combobox" aria-expanded="true" aria-controls={listId}
            aria-activedescendant={results.length ? `${listId}-${sel}` : undefined} aria-autocomplete="list" autoComplete="off" spellCheck={false} aria-label="Search" />
        </div>
        <ul className="cmdk-list" id={listId} role="listbox" aria-label="Results">
          {results.length === 0 && <li role="option" aria-selected="false" className="muted" style={{ cursor: 'default' }}>Nothing matches “{q}”.</li>}
          {results.map((c, i) => (
            <li key={c.id} id={`${listId}-${i}`} role="option" aria-selected={i === sel} onMouseMove={() => setSel(i)} onClick={c.run}><c.icon size={18} aria-hidden />{c.label}<span className="hint">{c.hint}</span></li>
          ))}
        </ul>
        <div className="cmdk-foot"><span><kbd>↑</kbd> <kbd>↓</kbd> to move</span><span><kbd><CornerDownLeft size={11} aria-label="Enter" /></kbd> to open</span><span><kbd>Esc</kbd> to close</span></div>
      </div>
    </div>
  );
}

/** Wraps the page content: skip link target, focus handling after navigation, and the global Ctrl/Cmd+K shortcut. */
export function Shell({ children }: { children: ReactNode }) {
  const [drawer, setDrawer] = useState(false);
  const [palette, setPalette] = useState(false);
  const path = usePathname();
  const main = useRef<HTMLElement>(null);
  const menuBtn = useRef<HTMLButtonElement>(null);
  const first = useRef(true);

  useEffect(() => { setDrawer(false); if (first.current) { first.current = false; return; } main.current?.focus({ preventScroll: true }); }, [path]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setPalette((p) => !p); } };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);
  const closeDrawer = useCallback(() => { setDrawer(false); menuBtn.current?.focus(); }, []);
  const closePalette = useCallback(() => setPalette(false), []);

  return (
    <div className="app">
      <a href="#main" className="skip">Skip to content</a>
      <Sidebar open={drawer} onClose={closeDrawer} />
      <div style={{ minWidth: 0 }}>
        <Topbar onMenu={() => setDrawer(true)} onSearch={() => setPalette(true)} menuRef={menuBtn} />
        <main id="main" ref={main} tabIndex={-1} style={{ outline: 'none' }}><div className="page">{children}</div></main>
      </div>
      {palette && <CommandPalette onClose={closePalette} />}
    </div>
  );
}

