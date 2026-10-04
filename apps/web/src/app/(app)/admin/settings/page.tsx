'use client';
import { useId, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Inbox, LifeBuoy } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuth } from '@/components/auth';
import { Alert, LoadError, PageHead, PageLoading, Spinner, errorText, useLoad, useUi } from '@/components/ui';
import { HEX6, applyBranding, brandUsable, contrastWithWhite } from '@/lib/theme';
import styles from './settings.module.css';

/** The stylesheet's own default (--brand-base in globals.css), used when the organisation has not chosen a colour. */
const DEFAULT_BRAND = '#3b5bdb';
const WELCOME_MAX = 300;

type Branding = Record<string, unknown>;
interface SettingsRecord { branding?: Branding | null }

/** Adds the leading # when someone types or pastes six hex digits without it. */
const normaliseHex = (s: string) => { const t = s.trim(); return /^[0-9a-f]{6}$/i.test(t) ? `#${t}` : t; };
const toHex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

/** Darkens a colour in small steps (about 4% each, keeping its hue) until white text on it reaches the 4.5 : 1 that buttons need. */
function darkenUntilReadable(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  let r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  let c = hex.toLowerCase();
  for (let i = 0; i < 200 && !brandUsable(c); i++) {
    r = Math.floor(r * 0.96); g = Math.floor(g * 0.96); b = Math.floor(b * 0.96);
    c = toHex(r, g, b);
  }
  return c;
}

const savedColour = (b: Branding) => (typeof b.primaryColor === 'string' && HEX6.test(b.primaryColor) ? b.primaryColor.toLowerCase() : '');
const savedWelcome = (b: Branding) => (typeof b.welcomeMessage === 'string' ? b.welcomeMessage.trim() : '');

export default function BrandingPage() {
  const load = useLoad(() => api<SettingsRecord>('/settings'), []);
  if (load.loading || (load.refreshing && !load.data)) return <PageLoading rows={3} />;
  if (!load.data) {
    return (
      <>
        <PageHead title="Branding" sub="Your organisation's colour and welcome message" />
        <LoadError message={load.error ?? 'The settings could not be loaded.'} onRetry={load.reload} />
      </>
    );
  }
  return <BrandingForm initial={load.data.data?.branding ?? {}} />;
}

function BrandingForm({ initial }: { initial: Branding }) {
  const ui = useUi();
  const { can, session } = useAuth();
  const canManage = can('settings.manage');
  const id = useId();
  const hexRef = useRef<HTMLInputElement>(null);

  // `base` is what is saved on the server; the fields below are the unsaved edit.
  const [base, setBase] = useState({ branding: initial, colour: savedColour(initial), welcome: savedWelcome(initial) });
  const [colour, setColour] = useState(base.colour);
  const [welcome, setWelcome] = useState(base.welcome);
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);

  const text = colour.trim();
  const hasColour = text !== '';
  const valid = HEX6.test(text);
  const readable = valid && brandUsable(text);
  // The preview shows the typed colour when it is a colour, otherwise what is saved (or the default), so it never goes blank mid-typing.
  const preview = valid ? text.toLowerCase() : base.colour || DEFAULT_BRAND;
  const ratio = contrastWithWhite(preview);
  const showContrast = !hasColour || valid;
  const pass = brandUsable(preview);
  const problem = !hasColour ? null
    : !valid ? (touched ? 'Enter a six-digit hex colour such as #3b5bdb.' : null)
      : !readable ? `This colour is too light: white text on it has a contrast ratio of ${ratio.toFixed(2)} : 1, and buttons need at least 4.5 : 1 to be readable. It cannot be saved. Darken it or pick another colour.`
        : null;
  const dirty = (hasColour ? text.toLowerCase() : '') !== base.colour || welcome.trim() !== base.welcome;
  const orgName = session?.tenant?.name ?? 'Your organisation';

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canManage || saving) return;
    setTouched(true);
    if (hasColour && (!valid || !readable)) {
      hexRef.current?.focus();
      ui.err(!valid ? 'Enter a six-digit hex colour such as #3b5bdb.' : 'That colour is too light for white button text. Use "Darken until readable" or pick another colour.');
      return;
    }
    setSaving(true);
    // Only branding is sent, and unknown keys already stored there are kept. A cleared value is sent as null (the API's "reset").
    const branding: Branding = { ...base.branding, primaryColor: hasColour ? text.toLowerCase() : null, welcomeMessage: welcome.trim() || null };
    try {
      const r = await api<SettingsRecord>('/settings', { method: 'PUT', body: { branding } });
      const saved = r.data?.branding ?? branding;
      applyBranding(saved); // the whole app recolours now
      setBase({ branding: saved, colour: savedColour(saved), welcome: savedWelcome(saved) });
      setColour(savedColour(saved)); setWelcome(savedWelcome(saved)); setTouched(false);
      ui.ok('Branding saved.');
    } catch (err) { ui.err(errorText(err)); } finally { setSaving(false); }
  }

  return (
    <>
      <PageHead title="Branding" sub="Your organisation's colour and the welcome message customers see" />
      <form className="form-col stack" onSubmit={submit} noValidate>
        {!canManage && <Alert kind="info">You can see the branding but not change it. Ask an administrator who can manage settings.</Alert>}

        <section className="card">
          <h2>Brand colour</h2>
          <p className="muted">Used for buttons, links, the active menu item and badges across the workspace. In dark mode the app lightens it automatically.</p>

          <label htmlFor={`${id}-hex`}>Colour</label>
          <div className={styles.pickRow}>
            <label htmlFor={`${id}-picker`} className="sr-only">Pick a colour</label>
            <input id={`${id}-picker`} type="color" value={preview} disabled={!canManage} onChange={(e) => setColour(e.target.value)} />
            <input id={`${id}-hex`} ref={hexRef} type="text" value={colour} placeholder={DEFAULT_BRAND} maxLength={7} spellCheck={false} autoComplete="off" disabled={!canManage}
              aria-invalid={problem ? true : undefined} aria-describedby={`${id}-hint${problem ? ` ${id}-msg` : ''}`}
              onChange={(e) => setColour(normaliseHex(e.target.value))} onBlur={() => setTouched(true)} />
          </div>
          <div className="field-hint" id={`${id}-hint`}>Six-digit hex such as {DEFAULT_BRAND}. Leave it empty to use the default colour.</div>
          {problem && <div className="field-err" id={`${id}-msg`} role="alert">{problem}</div>}

          {showContrast && (
            <div className={`${styles.swatchRow} mt`}>
              <div className={styles.swatch} style={{ background: preview }} aria-hidden>Aa</div>
              <div className={styles.verdict} role="status">
                <strong>{ratio.toFixed(2)} : 1</strong>{' '}<span className={`badge ${pass ? 'ok' : 'bad'}`}>{pass ? 'Passes' : 'Too light'}</span>
                <div className="field-hint" style={{ marginTop: 2 }}>
                  {pass ? `White text on ${hasColour ? 'this colour' : 'the default colour'} is easy to read (at least 4.5 : 1).` : 'Buttons use white text, which needs at least 4.5 : 1 against the colour.'}
                </div>
              </div>
            </div>
          )}

          {canManage && (
            <div className={styles.actions}>
              {valid && !readable && <button type="button" onClick={() => setColour(darkenUntilReadable(text))}>Darken until readable</button>}
              <button type="button" onClick={() => { setColour(''); setTouched(false); }} disabled={!hasColour}>Reset to default</button>
            </div>
          )}
        </section>

        <section className="card">
          <h2>Live preview</h2>
          <p className="muted">How the colour looks in the light theme. Nothing changes in the app until you save.</p>
          <div className={styles.scope} style={{ '--brand-base': preview } as CSSProperties} role="group" aria-label="Live preview of the brand colour">
            <div className={styles.sample} aria-hidden="true">
              <span className="logo">{orgName.charAt(0).toUpperCase()}</span>
              <span className="btn primary">Primary button</span>
              <span style={{ color: 'var(--brand-text)', textDecoration: 'underline', fontWeight: 550 }}>A link</span>
              <span className="badge brand">Badge</span>
            </div>
            <div className={`nav ${styles.nav}`} aria-hidden="true" style={{ padding: 0 }}>
              <a aria-current="page"><Inbox size={18} />Active menu item</a>
              <a><LifeBuoy size={18} />Another menu item</a>
            </div>
            <div className="hero" style={{ margin: 0, padding: '14px 16px' }} aria-hidden="true">
              <div><strong>Welcome to {orgName}</strong><div className="muted">{welcome.trim() || 'Your welcome message appears here.'}</div></div>
            </div>
          </div>
        </section>

        <section className="card">
          <h2>Welcome message</h2>
          <label htmlFor={`${id}-welcome`}>Message <span className="opt muted">(optional)</span></label>
          <textarea id={`${id}-welcome`} rows={3} maxLength={WELCOME_MAX} value={welcome} disabled={!canManage} aria-describedby={`${id}-welcome-hint`} placeholder="For example: Tell us what you need and we will reply within one working day."
            onChange={(e) => setWelcome(e.target.value)} />
          <div className={`field-hint ${styles.counter}`} id={`${id}-welcome-hint`}>
            <span>Shown to customers at the top of their home page.</span>
            <span aria-label={`${welcome.length} of ${WELCOME_MAX} characters`}>{welcome.length} / {WELCOME_MAX}</span>
          </div>
        </section>

        {canManage && (
          <div className="form-actions">
            <button type="button" disabled={!dirty || saving} onClick={() => { setColour(base.colour); setWelcome(base.welcome); setTouched(false); }}>Discard changes</button>
            <button type="submit" className="primary" disabled={!dirty || saving}>{saving && <Spinner />}Save branding</button>
          </div>
        )}
      </form>
    </>
  );
}
