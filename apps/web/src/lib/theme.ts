'use client';
import { useCallback, useEffect, useState } from 'react';

export type ThemePref = 'system' | 'light' | 'dark';
const KEY = 'theme';

/** Inlined in <head> so the saved theme is applied before first paint (no flash of the wrong theme). */
export const THEME_INIT_SCRIPT = `try{var t=localStorage.getItem('${KEY}');if(t==='light'||t==='dark')document.documentElement.setAttribute('data-theme',t)}catch(e){}`;

function readPref(): ThemePref {
  try { const t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : 'system'; } catch { return 'system'; }
}

export function useTheme() {
  const [pref, setPref] = useState<ThemePref>('system');
  useEffect(() => setPref(readPref()), []);
  const set = useCallback((next: ThemePref) => {
    setPref(next);
    const el = document.documentElement;
    if (next === 'system') el.removeAttribute('data-theme'); else el.setAttribute('data-theme', next);
    try { if (next === 'system') localStorage.removeItem(KEY); else localStorage.setItem(KEY, next); } catch { /* private mode: the choice just lasts for this visit */ }
  }, []);
  const cycle = useCallback(() => set(pref === 'system' ? 'light' : pref === 'light' ? 'dark' : 'system'), [pref, set]);
  return { pref, set, cycle };
}

/* ---------- tenant branding ---------- */

export const HEX6 = /^#[0-9a-f]{6}$/i;

function channel(v: number) { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }
export function luminance(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
/** WCAG contrast ratio of white text on this colour. Primary buttons use white text, so a brand colour needs at least 4.5. */
export function contrastWithWhite(hex: string): number { return 1.05 / (luminance(hex) + 0.05); }
export const brandUsable = (hex: unknown): hex is string => typeof hex === 'string' && HEX6.test(hex) && contrastWithWhite(hex) >= 4.5;

/** Applies (or clears) the tenant's brand colour. Anything that is not a plain, readable hex colour is ignored. */
export function applyBranding(branding: Record<string, unknown> | null | undefined) {
  const el = document.documentElement;
  const c = branding?.primaryColor;
  if (brandUsable(c)) el.style.setProperty('--brand-base', c); else el.style.removeProperty('--brand-base');
}
