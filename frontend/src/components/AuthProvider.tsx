import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setUnauthorizedHandler } from '../services/api';
import type { PublicInfo, User } from '../types';
import { clearSessionData, onLogoutElsewhere } from '../utils/session';

interface AuthState {
  user: User | null;
  info: PublicInfo | null;
  loading: boolean;
  login: (username: string, password: string) => Promise<void>;
  setup: (data: { schoolName: string; username: string; password: string }) => Promise<void>;
  /** Sunucu oturumu kapatamazsa hata verir ve kullanıcı açık kalır (çıkış yapılmış gibi gösterilmez) */
  logout: () => Promise<void>;
  refreshInfo: () => Promise<void>;
  setUser: (u: User | null) => void;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [info, setInfo] = useState<PublicInfo | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshInfo = useCallback(async () => {
    try {
      setInfo(await api.get<PublicInfo>('/api/auth/status'));
    } catch {
      /* sunucu kapalı olabilir */
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    (async () => {
      await refreshInfo();
      try {
        const res = await api.get<{ user: User }>('/api/auth/me', { silent401: true });
        setUser(res.user);
      } catch {
        setUser(null);
      } finally {
        setLoading(false);
      }
    })();
  }, [refreshInfo]);

  // Ortak bilgisayarda açık kalan sayfalar: başka sekmede çıkış yapılınca bu sekme de kapanır;
  // tarayıcının bellekten geri getirdiği sayfada oturum yeniden denetlenir
  useEffect(() => {
    const stop = onLogoutElsewhere(() => setUser(null));
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      api
        .get<{ user: User }>('/api/auth/me', { silent401: true })
        .then((r) => setUser(r.user))
        .catch(() => setUser(null));
    };
    window.addEventListener('pageshow', onPageShow);
    return () => {
      stop();
      window.removeEventListener('pageshow', onPageShow);
    };
  }, []);

  const login = async (username: string, password: string) => {
    const res = await api.post<{ user: User }>('/api/auth/login', { username, password });
    setUser(res.user);
  };

  const setup = async (data: { schoolName: string; username: string; password: string }) => {
    const res = await api.post<{ user: User }>('/api/auth/setup', data);
    await refreshInfo();
    setUser(res.user);
  };

  const logout = async () => {
    await api.post('/api/auth/logout');
    clearSessionData();
    // Kullanıcı kalmayınca App.tsx her adresi giriş sayfasına yönlendirir
    setUser(null);
    await refreshInfo();
  };

  return (
    <AuthContext.Provider value={{ user, info, loading, login, setup, logout, refreshInfo, setUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('AuthProvider eksik');
  return ctx;
}
