import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api } from '../api';
import type { AdminUser } from '../types';

interface AuthContextValue {
  loading: boolean;
  needsSetup: boolean;
  isAdmin: boolean;
  admin: AdminUser | null;
  refresh: () => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  setup: (username: string, password: string, displayName?: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  loading: true,
  needsSetup: false,
  isAdmin: false,
  admin: null,
  refresh: async () => {},
  login: async () => {},
  setup: async () => {},
  logout: async () => {},
});

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [admin, setAdmin] = useState<AdminUser | null>(null);

  const refresh = useCallback(async () => {
    try {
      const data = await api.get<{ needsSetup: boolean; authenticated: boolean; admin: AdminUser | null }>('/api/auth/me');
      setNeedsSetup(data.needsSetup);
      setAdmin(data.authenticated ? data.admin : null);
    } catch {
      setAdmin(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const login = useCallback(async (username: string, password: string) => {
    const data = await api.post<{ admin: AdminUser }>('/api/auth/login', { username, password });
    setNeedsSetup(false);
    setAdmin(data.admin);
  }, []);

  const setup = useCallback(async (username: string, password: string, displayName?: string) => {
    const data = await api.post<{ admin: AdminUser }>('/api/auth/setup', { username, password, displayName });
    setNeedsSetup(false);
    setAdmin(data.admin);
  }, []);

  const logout = useCallback(async () => {
    await api.post('/api/auth/logout');
    setAdmin(null);
  }, []);

  return (
    <AuthContext.Provider value={{ loading, needsSetup, isAdmin: Boolean(admin), admin, refresh, login, setup, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
