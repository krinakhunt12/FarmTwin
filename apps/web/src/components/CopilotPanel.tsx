import { Suspense, lazy, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MessageSquare, X } from 'lucide-react';

const Chat = lazy(async () => ({ default: (await import('../features/chat')).Chat }));

/** Side panel available on every screen except the full assistant page. */
export function CopilotPanel({ farmId }: { farmId: string | null }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
      if ((e.ctrlKey || e.metaKey) && e.key === '/') { e.preventDefault(); setOpen((o) => !o); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  if (!farmId || pathname === '/copilot') return null;
  if (!open) {
    return <button type="button" onClick={() => setOpen(true)} aria-label="Open FarmTwin AI (Ctrl+/)" title="FarmTwin AI (Ctrl+/)" className="fixed bottom-4 right-4 z-30 ft-btn-primary !p-3 !rounded-full shadow-lg"><MessageSquare className="w-5 h-5" /></button>;
  }
  return (
    <aside aria-label="FarmTwin AI" className="fixed inset-y-0 right-0 z-40 w-full sm:w-[24rem] bg-surface dark:bg-darksurface border-l border-line dark:border-darkline p-4 flex flex-col gap-3 shadow-xl">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">FarmTwin AI</h2>
        <button type="button" aria-label="Close assistant" className="p-1" onClick={() => setOpen(false)}><X className="w-5 h-5" /></button>
      </div>
      <div className="flex-1 min-h-0"><Suspense fallback={<p className="text-sm text-muted">Loading…</p>}><Chat farmId={farmId} compact /></Suspense></div>
    </aside>
  );
}
