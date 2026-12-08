import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';

const AuthCtx = createContext(null);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }) {
  const qc = useQueryClient();
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(!getToken());

  const logout = useCallback(async (silent) => {
    if (!silent) { try { await api.post('/auth/logout'); } catch { /* already signed out */ } }
    setToken(null); setUser(null); qc.clear();
  }, [qc]);

  const refresh = useCallback(async () => { const r = await api.get('/auth/me'); setUser(r.user); return r.user; }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => { setToken(null); setUser(null); qc.clear(); });
    if (getToken()) refresh().catch(() => setToken(null)).finally(() => setReady(true));
  }, [qc, refresh]);

  const login = useCallback(async (username, password) => {
    const r = await api.post('/auth/login', { username, password });
    setToken(r.token); setUser(r.user); return r.user;
  }, []);

  const value = useMemo(() => {
    const perms = new Set(user?.permissions || []);
    return {
      user, ready, login, logout, refresh,
      can: (p) => perms.has(p),
      canAny: (...ps) => ps.some((p) => perms.has(p)),
    };
  }, [user, ready, login, logout, refresh]);
  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}
