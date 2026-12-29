import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2, Sparkles, X, XCircle } from 'lucide-react';
import { useTx } from '../locales/useTx';
import { useToastStore } from '../stores/toastStore';
import { cn } from '../utils/format';

export function BrandMark({ light = false }: { light?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={cn(
          'w-8 h-8 rounded-md flex items-center justify-center border shrink-0',
          light ? 'bg-lime text-forest border-lime' : 'bg-forest text-lime border-forest'
        )}
      >
        <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2.1">
          <rect x="3" y="3" width="7.5" height="7.5" rx="1" />
          <rect x="13.5" y="3" width="7.5" height="7.5" rx="1" />
          <rect x="3" y="13.5" width="7.5" height="7.5" rx="1" />
          <path d="M13.5 19c0-3 2.5-5.5 7.5-5.5 0 3.8-2.6 7-7.5 7v-1.5Z" fill="currentColor" stroke="none" />
        </svg>
      </div>
      <div className="leading-tight">
        <div className={cn('font-heading font-bold text-base tracking-tight', light ? 'text-white' : 'text-ink dark:text-white')}>
          FarmTwin
        </div>
        <div className={cn('text-[10px] font-mono uppercase tracking-[0.14em]', light ? 'text-lime/90' : 'text-muted')}>
          Digital Twin
        </div>
      </div>
    </div>
  );
}

export function SimulatedBadge({ label = 'Simulated Telemetry', className }: { label?: string; className?: string }) {
  const tx = useTx();
  return (
    <span
      className={cn(
        'ft-badge bg-sand dark:bg-[#1A2920] text-forest dark:text-lime border-line dark:border-darkline',
        className
      )}
    >
      <span className="w-1.5 h-1.5 rounded-full bg-olive dark:bg-lime ft-pulse-dot" />
      {tx(label)}
    </span>
  );
}

export function PageHeader({
  title,
  description,
  actions,
  badge,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  const tx = useTx();
  return (
    <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 mb-6 border-b border-line dark:border-darkline">
      <div>
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-2xl sm:text-3xl font-bold text-ink dark:text-white">{tx(title)}</h1>
          {badge}
        </div>
        {description && <p className="mt-1 text-sm text-muted dark:text-[#9BB0A3] max-w-2xl">{tx(description)}</p>}
      </div>
      {actions && <div className="flex items-center gap-2.5 flex-wrap">{actions}</div>}
    </div>
  );
}

export function AnimatedNumber({ value, decimals = 0, prefix = '', suffix = '' }: { value: number; decimals?: number; prefix?: string; suffix?: string }) {
  const [display, setDisplay] = useState(value);

  useEffect(() => {
    const start = display;
    const diff = value - start;
    if (Math.abs(diff) < 0.01) {
      setDisplay(value);
      return;
    }
    const duration = 450;
    const t0 = performance.now();
    let raf = 0;
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplay(start + diff * eased);
      if (p < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <span className="font-mono-num">
      {value < 0 && '−'}
      {prefix}
      {new Intl.NumberFormat('en-IN', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      }).format(Number.isFinite(display) ? Math.abs(display) : 0)}
      {suffix}
    </span>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'default',
  prefix = '',
  suffix = '',
  decimals = 0,
}: {
  label: string;
  value: number | string;
  sublabel?: string;
  icon?: ReactNode;
  tone?: 'default' | 'forest' | 'water' | 'amber' | 'danger';
  prefix?: string;
  suffix?: string;
  decimals?: number;
}) {
  const tx = useTx();
  const barColor =
    tone === 'forest'
      ? 'bg-forest dark:bg-lime'
      : tone === 'water'
        ? 'bg-water'
        : tone === 'amber'
          ? 'bg-amber'
          : tone === 'danger'
            ? 'bg-danger'
            : 'bg-olive';

  return (
    <div className="ft-panel p-4 relative overflow-hidden">
      <div className={cn('absolute top-0 left-0 right-0 h-[3px]', barColor)} />
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-wider text-muted dark:text-[#9BB0A3]">{tx(label)}</span>
        {icon && <span className="text-muted dark:text-[#9BB0A3]">{icon}</span>}
      </div>
      <div className="mt-2.5 text-2xl font-semibold text-ink dark:text-white tracking-tight">
        {typeof value === 'number' ? (
          <AnimatedNumber value={value} decimals={decimals} prefix={prefix} suffix={suffix} />
        ) : (
          <span className="font-mono-num">{value}</span>
        )}
      </div>
      {sublabel && <div className="mt-1 text-xs text-muted dark:text-[#9BB0A3]">{sublabel}</div>}
    </div>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    optimal: 'bg-[#EBF4DF] text-forest border-[#C3DBA5] dark:bg-[#1D3222] dark:text-lime dark:border-[#2F4F37]',
    online: 'bg-[#EBF4DF] text-forest border-[#C3DBA5] dark:bg-[#1D3222] dark:text-lime dark:border-[#2F4F37]',
    running: 'bg-[#EBF4DF] text-forest border-[#C3DBA5] dark:bg-[#1D3222] dark:text-lime dark:border-[#2F4F37]',
    resolved: 'bg-[#EBF4DF] text-forest border-[#C3DBA5] dark:bg-[#1D3222] dark:text-lime dark:border-[#2F4F37]',
    moderate: 'bg-[#FEF6E6] text-[#9A6309] border-[#F4D59B] dark:bg-[#332711] dark:text-amber dark:border-[#5C441A]',
    warning: 'bg-[#FEF6E6] text-[#9A6309] border-[#F4D59B] dark:bg-[#332711] dark:text-amber dark:border-[#5C441A]',
    scheduled: 'bg-[#EAF4FC] text-[#1E6294] border-[#B2D7F2] dark:bg-[#122A3A] dark:text-water dark:border-[#1E4763]',
    info: 'bg-[#EAF4FC] text-[#1E6294] border-[#B2D7F2] dark:bg-[#122A3A] dark:text-water dark:border-[#1E4763]',
    stressed: 'bg-[#FDECEA] text-[#9B2A26] border-[#F3B9B7] dark:bg-[#361918] dark:text-[#FF8E8A] dark:border-[#5E2826]',
    critical: 'bg-[#FDECEA] text-[#9B2A26] border-[#F3B9B7] dark:bg-[#361918] dark:text-[#FF8E8A] dark:border-[#5E2826]',
    faulty: 'bg-[#FDECEA] text-[#9B2A26] border-[#F3B9B7] dark:bg-[#361918] dark:text-[#FF8E8A] dark:border-[#5E2826]',
    paused: 'bg-sand text-muted border-line dark:bg-[#1C2A22] dark:text-[#9BB0A3] dark:border-darkline',
    offline: 'bg-sand text-muted border-line dark:bg-[#1C2A22] dark:text-[#9BB0A3] dark:border-darkline',
  };
  return (
    <span className={cn('ft-badge', map[status] || 'bg-sand text-muted border-line')}>
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div className="ft-panel p-5 animate-pulse space-y-3">
      <div className="h-3.5 bg-sand-dark dark:bg-[#23362B] rounded w-1/3" />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="h-5 bg-sand-dark dark:bg-[#23362B] rounded" style={{ width: `${90 - i * 15}%` }} />
      ))}
    </div>
  );
}

export function LoadingScreen({ label }: { label?: string }) {
  if (!label) return <SkeletonPage />;
  return (
    <div className="flex flex-col items-center justify-center py-20 gap-3 text-muted">
      <Loader2 className="w-6 h-6 animate-spin text-forest dark:text-lime" />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  const tx = useTx();
  return (
    <div className="ft-panel p-10 text-center flex flex-col items-center justify-center gap-3">
      <div className="w-11 h-11 rounded-md bg-sand dark:bg-[#1D2F24] border border-line dark:border-darkline flex items-center justify-center text-olive dark:text-lime">
        {icon ?? <Sparkles className="w-5 h-5" />}
      </div>
      <h3 className="text-base font-semibold text-ink dark:text-white">{tx(title)}</h3>
      <p className="text-sm text-muted dark:text-[#9BB0A3] max-w-md">{tx(description)}</p>
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function InlineBanner({
  tone = 'info',
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  children: ReactNode;
}) {
  const styles = {
    info: 'bg-[#F0F7FC] border-[#BBD9EE] text-[#1C4D72] dark:bg-[#132938] dark:border-[#234A65] dark:text-[#A9D5F5]',
    warning: 'bg-[#FDF6E8] border-[#F0D39A] text-[#7A4F07] dark:bg-[#2F230E] dark:border-[#594119] dark:text-[#F4C86A]',
    danger: 'bg-[#FDEEEA] border-[#F0BDB9] text-[#842420] dark:bg-[#331817] dark:border-[#5B2724] dark:text-[#F5A39F]',
    success: 'bg-[#EFF5E6] border-[#C6DAA8] text-[#183D2B] dark:bg-[#182E20] dark:border-[#2F513B] dark:text-lime',
  }[tone];
  const Icon = tone === 'warning' ? AlertTriangle : tone === 'danger' ? XCircle : tone === 'success' ? CheckCircle2 : Info;
  return (
    <div className={cn('flex items-start gap-2.5 p-3 rounded-md border text-xs leading-relaxed', styles)}>
      <Icon className="w-4 h-4 shrink-0 mt-0.5" />
      <div>{children}</div>
    </div>
  );
}

export function Panel({ title, subtitle, actions, className, children }: {
  title: string; subtitle?: string; actions?: ReactNode; className?: string; children: ReactNode;
}) {
  const tx = useTx();
  return (
    <section className={cn('ft-panel p-5 min-w-0', className)}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <h3 className="text-base font-semibold">{tx(title)}</h3>
          {subtitle && <p className="text-xs text-muted">{subtitle}</p>}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  const tx = useTx();
  return (
    <div role="alert" className="ft-panel p-8 text-center space-y-3">
      <XCircle className="w-6 h-6 text-danger mx-auto" />
      <h3 className="font-semibold">{tx('Could not load this page')}</h3>
      <p className="text-sm text-muted">{message}</p>
      <button type="button" className="ft-btn-secondary" onClick={onRetry}>{tx('Try again')}</button>
    </div>
  );
}

export function SkeletonPage() {
  return (
    <div className="space-y-5" aria-busy="true" aria-label="Loading">
      <div className="h-8 w-64 rounded bg-sand-dark dark:bg-[#23362B] animate-pulse" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{[0, 1, 2, 3].map((i) => <SkeletonCard key={i} rows={1} />)}</div>
      <div className="grid lg:grid-cols-2 gap-5"><SkeletonCard rows={4} /><SkeletonCard rows={4} /></div>
    </div>
  );
}

export function Toaster() {
  const { toasts, drop } = useToastStore();
  return (
    <div aria-live="polite" className="fixed bottom-4 right-4 z-[60] w-[min(360px,calc(100vw-2rem))] space-y-2">
      {toasts.map((t) => (
        <div key={t.id} className="flex items-start gap-2 bg-surface dark:bg-darksurface rounded-md">
          <div className="flex-1"><InlineBanner tone={t.tone}>{t.text}</InlineBanner></div>
          <button type="button" aria-label="Dismiss" onClick={() => drop(t.id)} className="p-1 text-muted"><X className="w-4 h-4" /></button>
        </div>
      ))}
    </div>
  );
}
