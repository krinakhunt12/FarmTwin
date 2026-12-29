import { create } from 'zustand';
import type { SupportedLanguage } from '@farmtwin/shared-types';
import i18n from '../locales/i18n';

interface UIState {
  darkMode: boolean;
  sidebarCollapsed: boolean;
  mobileMenuOpen: boolean;
  lowPerf2D: boolean;
  language: SupportedLanguage;
  selectedFarmId: string | null;
  toggleDarkMode: () => void;
  toggleSidebar: () => void;
  setMobileMenuOpen: (v: boolean) => void;
  setLowPerf2D: (v: boolean) => void;
  setLanguage: (lang: SupportedLanguage) => void;
  setSelectedFarmId: (id: string | null) => void;
}

const initialDark = localStorage.getItem('ft_dark') === 'true';
if (initialDark && typeof document !== 'undefined') {
  document.documentElement.classList.add('dark');
}

export const useUIStore = create<UIState>((set) => ({
  darkMode: initialDark,
  sidebarCollapsed: false,
  mobileMenuOpen: false,
  lowPerf2D: localStorage.getItem('ft_lowperf') === 'true',
  language: (localStorage.getItem('ft_lang') as SupportedLanguage) || 'en',
  selectedFarmId: localStorage.getItem('ft_farm_id'),
  toggleDarkMode: () =>
    set((s) => {
      const next = !s.darkMode;
      localStorage.setItem('ft_dark', String(next));
      document.documentElement.classList.toggle('dark', next);
      return { darkMode: next };
    }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setMobileMenuOpen: (v) => set({ mobileMenuOpen: v }),
  setLowPerf2D: (v) => {
    localStorage.setItem('ft_lowperf', String(v));
    set({ lowPerf2D: v });
  },
  setLanguage: (language) => {
    localStorage.setItem('ft_lang', language);
    void i18n.changeLanguage(language);
    set({ language });
  },
  setSelectedFarmId: (id) => {
    if (id) localStorage.setItem('ft_farm_id', id);
    else localStorage.removeItem('ft_farm_id');
    set({ selectedFarmId: id });
  },
}));
