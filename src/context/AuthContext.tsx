import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { isUsingMocks } from '../services/api';
import * as saasApi from '../services/saasApi';
import type { AuthUser } from '../types/saas';

type AuthContextValue = {
  user: AuthUser | null;
  loading: boolean;
  refreshUser: () => Promise<AuthUser | null>;
  setUser: (user: AuthUser | null) => void;
  signOut: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: false,
  refreshUser: async () => null,
  setUser: () => {},
  signOut: async () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const mocksEnabled = isUsingMocks();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(!mocksEnabled);

  const refreshUser = useCallback(async (): Promise<AuthUser | null> => {
    if (isUsingMocks()) {
      setUser(null);
      setLoading(false);
      return null;
    }
    try {
      const res = await saasApi.fetchMe();
      setUser(res.user);
      return res.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!mocksEnabled) {
      void refreshUser();
    }
  }, [mocksEnabled, refreshUser]);

  const signOut = useCallback(async () => {
    try {
      await saasApi.logout();
    } catch {
      // Clear local state cleanly regardless of network response
    }
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, refreshUser, setUser, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
