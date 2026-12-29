import { create } from 'zustand';
import type { SupportedLanguage, UserRole } from '@farmtwin/shared-types';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  language: SupportedLanguage;
  phone?: string;
  region?: string;
  emailVerified: boolean;
  isActive: boolean;
  notificationPrefs?: { inApp: boolean; email: boolean; criticalOnly: boolean };
  dashboardLayout?: string[];
  bookmarkedArticles?: string[];
}

interface AuthState {
  user: AuthUser | null;
  accessToken: string | null;
  isAuthenticated: boolean;
  /** False until the stored session has been checked against the refresh cookie. */
  ready: boolean;
  setSession: (user: AuthUser, token: string) => void;
  setUser: (user: AuthUser) => void;
  setReady: () => void;
  clearSession: () => void;
}

// Only remembers that someone was signed in. The access token lives in memory,
// and the refresh token is an HTTP-only cookie that scripts cannot read.
localStorage.removeItem('ft_token');
localStorage.removeItem('ft_user');

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  accessToken: null,
  isAuthenticated: false,
  ready: false,
  setSession: (user, accessToken) => {
    localStorage.setItem('ft_session', '1');
    localStorage.setItem('ft_uid', user.id);
    set({ user, accessToken, isAuthenticated: true, ready: true });
  },
  setUser: (user) => set({ user }),
  setReady: () => set({ ready: true }),
  clearSession: () => {
    localStorage.removeItem('ft_session');
    localStorage.removeItem('ft_farm_id');
    set({ user: null, accessToken: null, isAuthenticated: false, ready: true });
  },
}));

/** Identifies whose offline data is on this device; not a credential. */
export const lastUserId = () => localStorage.getItem('ft_uid');
export const hadSession = () => localStorage.getItem('ft_session') === '1';
