import { useEffect, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  DollarSign,
  Droplets,
  FileText,
  FlaskConical,
  GitCompareArrows,
  LayoutDashboard,
  Leaf,
  LogOut,
  Map,
  Menu,
  Moon,
  PieChart,
  Radio,
  Scale,
  Settings,
  ShieldCheck,
  Sparkles,
  Sprout,
  Sun,
  Tractor,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../services/api';
import { toast } from '../stores/toastStore';
import { useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';
import { useFarmSocket } from '../hooks/useFarmSocket';
import { BrandMark, SimulatedBadge } from '../components/UI';
import { cn } from '../utils/format';
import { FEATURES, FEATURE_GROUPS } from '../features/registry';
import { CopilotPanel } from '../components/CopilotPanel';
import { CommandPalette } from '../components/CommandPalette';
import { useTx } from '../locales/useTx';
import { OfflineStatus } from '../offline/OfflineStatus';
import { clearOffline, queued } from '../offline/store';

interface NavGroup {
  heading: string;
  items: Array<{ to: string; labelKey: string; icon: typeof LayoutDashboard; roles?: string[] }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    heading: 'Overview',
    items: [
      { to: '/dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
      { to: '/farms', labelKey: 'nav.farms', icon: Tractor },
      { to: '/builder', labelKey: 'nav.builder', icon: Map },
    ],
  },
  {
    heading: 'Simulation & IoT',
    items: [
      { to: '/sensors', labelKey: 'nav.sensors', icon: Radio },
      { to: '/growth', labelKey: 'nav.growth', icon: Sprout },
      { to: '/irrigation', labelKey: 'nav.irrigation', icon: Droplets },
      { to: '/yield', labelKey: 'nav.yield', icon: BarChart3 },
      { to: '/what-if', labelKey: 'nav.whatif', icon: FlaskConical },
      { to: '/scenarios', labelKey: 'nav.scenarios', icon: GitCompareArrows },
    ],
  },
  {
    heading: 'Finance & Strategy',
    items: [
      { to: '/expenses', labelKey: 'nav.expenses', icon: DollarSign },
      { to: '/budgets', labelKey: 'nav.budgets', icon: PieChart },
      { to: '/profitability', labelKey: 'nav.profitability', icon: Scale },
      { to: '/sustainability', labelKey: 'nav.sustainability', icon: Leaf },
    ],
  },
  {
    heading: 'Intelligence',
    items: [
      { to: '/crops', labelKey: 'nav.crops', icon: Activity },
      { to: '/weather', labelKey: 'nav.weather', icon: CloudSun },
      { to: '/recommendations', labelKey: 'nav.recommendations', icon: Sparkles },
      { to: '/notifications', labelKey: 'nav.notifications', icon: Bell },
      { to: '/reports', labelKey: 'nav.reports', icon: FileText },
      { to: '/knowledge', labelKey: 'nav.knowledge', icon: BookOpen },
    ],
  },
  {
    heading: 'Account & Portals',
    items: [
      { to: '/expert', labelKey: 'nav.expert', icon: UserCheck, roles: ['expert', 'admin'] },
      { to: '/admin', labelKey: 'nav.admin', icon: ShieldCheck, roles: ['admin'] },
      { to: '/settings', labelKey: 'nav.settings', icon: Settings },
    ],
  },
];

const ALL_GROUPS: NavGroup[] = [
  ...NAV_GROUPS.slice(0, -1),
  ...FEATURE_GROUPS.map((heading) => ({
    heading,
    items: FEATURES.filter((f) => f.group === heading).map((f) => ({ to: f.path, labelKey: f.label, icon: f.icon })),
  })).filter((g) => g.items.length),
  NAV_GROUPS[NAV_GROUPS.length - 1],
];

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const tx = useTx();
  const navText = (key: string) => (key.startsWith('nav.') ? t(key) : tx(key));
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, clearSession } = useAuthStore();
  const {
    darkMode,
    sidebarCollapsed,
    mobileMenuOpen,
    language,
    selectedFarmId,
    toggleDarkMode,
    toggleSidebar,
    setMobileMenuOpen,
    setLanguage,
    setSelectedFarmId,
  } = useUIStore();

  const { data: farmsRes } = useQuery({
    queryKey: ['farms'],
    queryFn: async () => (await api.get('/farms')).data,
  });
  const farms: Array<{ _id: string; name: string }> = farmsRes?.data ?? [];

  useEffect(() => {
    // Also replaces a remembered farm that this account can no longer access.
    if (farms.length > 0 && !farms.some((f) => f._id === selectedFarmId)) setSelectedFarmId(farms[0]._id);
  }, [farms, selectedFarmId, setSelectedFarmId]);

  useEffect(() => {
    if (!localStorage.getItem('ft_lang') && user?.language) setLanguage(user.language);
  }, [user?.language, setLanguage]);

  const { data: notifRes } = useQuery({
    queryKey: ['notifications-count'],
    queryFn: async () => (await api.get('/notifications')).data.data,
    refetchInterval: 30000,
  });
  const unreadCount = notifRes?.unreadCount ?? 0;

  const { connected } = useFarmSocket(selectedFarmId, (event) => {
    const refresh = (...keys: string[]) => keys.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
    // One farm:updated arrives per tick, so heavy refreshes hang off it alone.
    if (event === 'farm:updated') {
      refresh('dashboard-summary', 'sensor-readings', 'sensors', 'farm-detail', 'crop-cycles', 'irrigation-advice', 'sim-status');
    }
    if (event === 'irrigation:completed') refresh('irrigation-logs', 'irrigation-schedules');
    if (event === 'simulation:completed') toast('success', 'Simulation complete: every crop reached harvest.');
    if (event === 'alert:created') refresh('notifications-count', 'notifications');
    if (event === 'recommendation:created') refresh('recommendations');
  });

  const handleLogout = async () => {
    const waiting = user ? await queued(user.id).catch(() => []) : [];
    if (waiting.length && !confirm(`${waiting.length} offline change(s) have not been sent and will be deleted. Sign out anyway?`)) return;
    try {
      await api.post('/auth/logout');
    } catch {
      // ignore
    }
    await clearOffline().catch(() => undefined);
    clearSession();
    qc.clear();
    setSelectedFarmId(null);
    navigate('/login');
  };

  const renderNav = (mobile = false) => (
    <div className="flex flex-col h-full">
      <div className="h-16 px-4 flex items-center justify-between border-b border-line dark:border-darkline shrink-0">
        {(!sidebarCollapsed || mobile) && <BrandMark />}
        {mobile ? (
          <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-muted hover:text-ink">
            <X className="w-5 h-5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1.5 rounded border border-line dark:border-darkline text-muted hover:text-ink dark:hover:text-white"
            aria-label="Toggle sidebar"
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        )}
      </div>

      <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-5">
        {ALL_GROUPS.map((group) => {
          const visibleItems = group.items.filter(
            (item) => !item.roles || (user && item.roles.includes(user.role))
          );
          if (visibleItems.length === 0) return null;
          return (
            <div key={group.heading}>
              {(!sidebarCollapsed || mobile) && (
                <div className="px-2.5 mb-1.5 text-[10px] font-mono uppercase tracking-[0.14em] text-muted">
                  {group.heading}
                </div>
              )}
              <div className="space-y-0.5">
                {visibleItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <NavLink
                      key={item.to}
                      to={item.to}
                      onClick={() => mobile && setMobileMenuOpen(false)}
                      className={({ isActive }) =>
                        cn(
                          'flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm font-medium transition-colors',
                          isActive
                            ? 'bg-forest text-white dark:bg-lime dark:text-forest'
                            : 'text-ink/80 dark:text-[#C5D5CA] hover:bg-sand dark:hover:bg-[#1B2C22]'
                        )
                      }
                      title={navText(item.labelKey)}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      {(!sidebarCollapsed || mobile) && <span className="truncate">{navText(item.labelKey)}</span>}
                    </NavLink>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t border-line dark:border-darkline shrink-0">
        {(!sidebarCollapsed || mobile) && user && (
          <div className="mb-2 px-2">
            <div className="text-xs font-semibold text-ink dark:text-white truncate">{user.name}</div>
            <div className="text-[11px] font-mono uppercase text-olive dark:text-lime">{user.role}</div>
          </div>
        )}
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 px-2.5 py-2 rounded-md text-xs font-medium text-danger hover:bg-[#FDEEEA] dark:hover:bg-[#2F1A19] transition-colors"
        >
          <LogOut className="w-4 h-4" />
          {(!sidebarCollapsed || mobile) && <span>{t('nav.logout')}</span>}
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-sand dark:bg-darkbg text-ink dark:text-[#EEF2EC]">
      {/* Desktop Sidebar */}
      <aside
        className={cn(
          'hidden lg:block sticky top-0 h-screen bg-surface dark:bg-darksurface border-r border-line dark:border-darkline transition-all duration-200 shrink-0',
          sidebarCollapsed ? 'w-[68px]' : 'w-[244px]'
        )}
      >
        {renderNav(false)}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/40" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-64 max-w-[82vw] bg-surface dark:bg-darksurface h-full z-10 border-r border-line dark:border-darkline">
            {renderNav(true)}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Topbar */}
        <header className="sticky top-0 z-30 h-16 bg-surface/95 dark:bg-darksurface/95 border-b border-line dark:border-darkline px-4 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-md border border-line dark:border-darkline"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>

            {farms.length > 0 && (
              <select
                value={selectedFarmId ?? ''}
                onChange={(e) => setSelectedFarmId(e.target.value)}
                aria-label="Active farm"
                className="ft-input !w-auto min-w-0 max-w-[250px] !py-1.5 font-medium truncate"
              >
                {farms.map((f) => (
                  <option key={f._id} value={f._id}>
                    {f.name}
                  </option>
                ))}
              </select>
            )}

            <div className="hidden md:flex items-center gap-2">
              <SimulatedBadge label={t('simulatedBadge')} />
              <span
                className={cn(
                  'ft-badge',
                  connected
                    ? 'bg-[#EBF4DF] text-forest border-[#C3DBA5] dark:bg-[#1B3022] dark:text-lime dark:border-[#2F5238]'
                    : 'bg-sand text-muted border-line dark:bg-[#1A2920] dark:border-darkline'
                )}
              >
                {connected ? 'Socket Live' : 'Offline Sync'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <OfflineStatus farmId={selectedFarmId} />
            <CommandPalette
              commands={[
                ...ALL_GROUPS.flatMap((g) => g.items.filter((n) => !n.roles || (user && n.roles.includes(user.role))).map((n) => ({ id: n.to, label: navText(n.labelKey), hint: g.heading, to: n.to }))),
                ...farms.map((f) => ({ id: f._id, label: f.name, hint: 'Switch farm', run: () => setSelectedFarmId(f._id) })),
              ]}
            />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'hi' | 'gu')}
              aria-label="Language"
              className="ft-input !w-auto !py-1.5 !px-2 text-xs font-mono uppercase"
            >
              <option value="en">EN</option>
              <option value="hi">HI</option>
              <option value="gu">GU</option>
            </select>

            <button
              type="button"
              onClick={toggleDarkMode}
              className="p-2 rounded-md border border-line dark:border-darkline hover:bg-sand dark:hover:bg-[#1B2C22]"
              aria-label="Toggle color mode"
            >
              {darkMode ? <Sun className="w-4 h-4 text-lime" /> : <Moon className="w-4 h-4 text-forest" />}
            </button>

            <NavLink
              to="/notifications"
              className="relative p-2 rounded-md border border-line dark:border-darkline hover:bg-sand dark:hover:bg-[#1B2C22]"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-danger text-white text-[10px] font-mono font-semibold flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </NavLink>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1440px] w-full mx-auto">{children}</main>

        <footer className="px-4 sm:px-6 py-4 border-t border-line dark:border-darkline text-[11px] text-muted flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>{t('common.disclaimer')}</span>
          <span className="font-mono shrink-0">FarmTwin v1.0 · INR</span>
        </footer>
        <CopilotPanel farmId={selectedFarmId} />
      </div>
    </div>
  );
}
