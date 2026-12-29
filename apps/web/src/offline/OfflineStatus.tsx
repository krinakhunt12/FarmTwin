import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/authStore';
import { cacheFarm, syncNow, useNetwork, useQueue } from './sync';

/** Network indicator and pending-sync counter; also triggers sync when the connection returns. */
export function OfflineStatus({ farmId }: { farmId: string | null }) {
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const online = useNetwork();
  const ops = useQueue(userId);
  // Refreshed on each page change so records added since the last visit are kept too.
  const { pathname } = useLocation();
  useEffect(() => {
    if (online) void syncNow();
    if (online && farmId) void cacheFarm(farmId, 120_000);
  }, [online, farmId, pathname]);
  const label = !online ? 'Offline' : ops.length ? `${ops.length} to sync` : 'Online';
  return <Link to="/offline" className={`ft-badge ${!online || ops.length ? 'text-amber border-amber' : 'text-muted border-line dark:border-darkline'}`}>{label}</Link>;
}
