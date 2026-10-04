'use client';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { login as apiLogin, loginMfa as apiLoginMfa, logout as apiLogout, refreshSession, setSessionExpiredHandler, type MfaChallenge, type Session } from '@/lib/api';
import { applyBranding } from '@/lib/theme';

interface AuthState {
  status: 'loading' | 'anon' | 'authed';
  session: Session | null;
  /** True when the server ended the session (signed out elsewhere, expired, organisation suspended), as opposed to a first visit. */
  expired: boolean;
  login(input: { email: string; password: string; tenant?: string }): Promise<Session | MfaChallenge>;
  completeMfa(input: { mfaToken: string; code?: string; recoveryCode?: string }): Promise<Session>;
  /** Resolves false when the server could not be told (the device is signed out, but the session may still be valid elsewhere). */
  logout(): Promise<boolean>;
  can(permission: string): boolean;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthState['status']>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    refreshSession().then((s) => { setSession(s); setStatus(s ? 'authed' : 'anon'); });
    setSessionExpiredHandler(() => { setSession(null); setStatus('anon'); setExpired(true); });
    return () => setSessionExpiredHandler(null);
  }, []);

  // the organisation's brand colour applies everywhere while its people are signed in
  useEffect(() => { applyBranding(session?.tenant?.branding); }, [session]);

  const login = useCallback(async (input: { email: string; password: string; tenant?: string }) => {
    const s = await apiLogin(input);
    if ('mfaRequired' in s) return s; // second step is handled by the login page
    setSession(s); setStatus('authed'); setExpired(false);
    return s;
  }, []);
  const completeMfa = useCallback(async (input: { mfaToken: string; code?: string; recoveryCode?: string }) => {
    const s = await apiLoginMfa(input);
    setSession(s); setStatus('authed'); setExpired(false);
    return s;
  }, []);
  const logout = useCallback(async () => { const ok = await apiLogout(); setSession(null); setStatus('anon'); setExpired(false); return ok; }, []);
  // UI hint only. The API enforces every permission server-side.
  const can = useCallback((p: string) => !!session?.permissions.includes(p), [session]);

  return <Ctx.Provider value={{ status, session, expired, login, completeMfa, logout, can }}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const c = useContext(Ctx);
  if (!c) throw new Error('useAuth outside AuthProvider');
  return c;
}
