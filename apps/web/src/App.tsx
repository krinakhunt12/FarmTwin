import { Suspense, lazy, useEffect, type ComponentType, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MotionConfig, motion } from 'framer-motion';
import { hadSession, useAuthStore } from './stores/authStore';
// Bundled with the shell, not lazy, so it opens without a connection.
import { OfflinePage } from './pages/OfflinePage';
import { FEATURES } from './features/registry';
import { toast } from './stores/toastStore';
import { getErrorMessage, restoreSession } from './services/api';
import { AppShell } from './layouts/AppShell';
import { LoadingScreen, SkeletonPage, Toaster } from './components/UI';

const queryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (err) => toast('danger', getErrorMessage(err)) }),
  defaultOptions: { queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: false } },
});

/** Each page group is downloaded only when first visited. */
function page<M extends Record<string, unknown>>(load: () => Promise<M>, name: keyof M) {
  return lazy(async () => ({ default: (await load())[name] as ComponentType }));
}

const auth = () => import('./pages/AuthPages');
const farms = () => import('./pages/FarmPages');
const sim = () => import('./pages/SimulationPages');
const whatIf = () => import('./pages/WhatIfPages');
const finance = () => import('./pages/FinancePages');
const intel = () => import('./pages/IntelligencePages');
const portal = () => import('./pages/PortalPages');

const Landing = page(() => import('./pages/LandingPage'), 'LandingPage');
const NotFound = page(portal, 'NotFoundPage');
const SharedFarm = page(() => import('./pages/SharedFarmPage'), 'SharedFarmPage');
const PublicPassport = page(() => import('./pages/PublicPassportPage'), 'PublicPassportPage');

const PUBLIC: Array<[string, ComponentType]> = [
  ['/login', page(auth, 'LoginPage')],
  ['/register', page(auth, 'RegisterPage')],
  ['/forgot-password', page(auth, 'ForgotPasswordPage')],
  ['/reset-password', page(auth, 'ResetPasswordPage')],
  ['/verify-email', page(auth, 'VerifyEmailPage')],
];

const PRIVATE: Array<[string, ComponentType, string[]?]> = [
  ['/dashboard', page(() => import('./pages/DashboardPage'), 'DashboardPage')],
  ['/farms', page(farms, 'MyFarmsPage')],
  ['/farms/create', page(farms, 'CreateFarmPage')],
  ['/farms/:farmId', page(farms, 'FarmDetailsPage')],
  ['/builder', page(() => import('./pages/BuilderPage'), 'FarmBuilderPage')],
  ['/sensors', page(sim, 'SensorsPage')],
  ['/crops', page(sim, 'CropsPage')],
  ['/growth', page(sim, 'CropGrowthPage')],
  ['/irrigation', page(sim, 'IrrigationPage')],
  ['/yield', page(whatIf, 'YieldEstimationPage')],
  ['/what-if', page(whatIf, 'WhatIfLabPage')],
  ['/scenarios', page(whatIf, 'ScenarioComparePage')],
  ['/expenses', page(finance, 'ExpensesPage')],
  ['/budgets', page(finance, 'BudgetsPage')],
  ['/profitability', page(finance, 'ProfitabilityPage')],
  ['/sustainability', page(finance, 'SustainabilityPage')],
  ['/weather', page(intel, 'WeatherPage')],
  ['/recommendations', page(intel, 'RecommendationsPage')],
  ['/notifications', page(intel, 'NotificationsPage')],
  ['/reports', page(intel, 'ReportsPage')],
  ['/knowledge', page(intel, 'KnowledgeCenterPage')],
  ['/settings', page(intel, 'SettingsPage')],
  ['/expert', page(portal, 'ExpertDashboardPage'), ['expert', 'admin']],
  ['/admin', page(portal, 'AdminDashboardPage'), ['admin']],
];

for (const f of FEATURES) PRIVATE.push([f.path, lazy(async () => ({ default: await f.load() }))]);

function ProtectedRoute({ children, roles }: { children: ReactNode; roles?: string[] }) {
  const { isAuthenticated, user, ready } = useAuthStore();
  const { pathname } = useLocation();
  if (!ready) return <LoadingScreen label="Restoring your session..." />;
  // A remembered session that could not be restored means the server is unreachable.
  if (!isAuthenticated || !user) return <Navigate to={hadSession() ? '/offline' : '/login'} replace />;
  if (roles && !roles.includes(user.role)) return <Navigate to="/dashboard" replace />;
  return (
    <AppShell>
      <Suspense fallback={<SkeletonPage />}>
        <motion.div key={pathname} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.22 }}>
          {children}
        </motion.div>
      </Suspense>
    </AppShell>
  );
}

export function App() {
  useEffect(() => { restoreSession(); }, []);
  return (
    <QueryClientProvider client={queryClient}>
      {/* Honours the operating system's reduced-motion setting. */}
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <Suspense fallback={<LoadingScreen label="Loading..." />}>
            <Routes>
              <Route path="/" element={<Landing />} />
              <Route path="/passport/:token" element={<PublicPassport />} />
              <Route path="/offline" element={<OfflinePage />} />
              <Route path="/shared/:token" element={<SharedFarm />} />
              {PUBLIC.map(([path, Page]) => <Route key={path} path={path} element={<Page />} />)}
              {PRIVATE.map(([path, Page, roles]) => (
                <Route key={path} path={path} element={<ProtectedRoute roles={roles}><Page /></ProtectedRoute>} />
              ))}
              <Route path="*" element={<NotFound />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <Toaster />
      </MotionConfig>
    </QueryClientProvider>
  );
}

export default App;
