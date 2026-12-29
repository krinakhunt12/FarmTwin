import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search } from 'lucide-react';
import { useTx } from '../locales/useTx';
import { cn } from '../utils/format';

export interface Command { id: string; label: string; hint: string; run?: () => void; to?: string }

/** Ctrl/⌘+K opens a searchable list of every screen and farm. */
export function CommandPalette({ commands }: { commands: Command[] }) {
  const navigate = useNavigate();
  const tx = useTx();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
        setQuery('');
        setActive(0);
      } else if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    return commands.filter((c) => !q || `${c.label} ${tx(c.label)} ${c.hint}`.toLowerCase().includes(q)).slice(0, 12);
  }, [commands, query, tx]);

  const choose = (c?: Command) => {
    if (!c) return;
    setOpen(false);
    c.run?.();
    if (c.to) navigate(c.to);
  };

  return (
    <>
      <button type="button" onClick={() => { setOpen(true); setQuery(''); }} aria-label="Search" title="Search (Ctrl+K)" className="p-2 rounded-md border border-line dark:border-darkline">
        <Search className="w-4 h-4" />
      </button>
      {open && (
        <div className="fixed inset-0 z-[70] bg-black/40 p-4 pt-[12vh]" onClick={() => setOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Command palette" className="mx-auto max-w-lg ft-panel overflow-hidden" onClick={(e) => e.stopPropagation()}>
            <input autoFocus value={query} placeholder="Jump to a screen or farm…" aria-label="Command search" className="ft-input !border-0 !rounded-none"
              onChange={(e) => { setQuery(e.target.value); setActive(0); }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => Math.min(results.length - 1, a + 1)); }
                if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
                if (e.key === 'Enter') choose(results[active]);
              }} />
            <ul className="max-h-80 overflow-auto border-t border-line dark:border-darkline">
              {results.map((c, i) => (
                <li key={c.id}>
                  <button type="button" onClick={() => choose(c)} onMouseEnter={() => setActive(i)} className={cn('w-full flex justify-between px-4 py-2 text-sm text-left', i === active && 'bg-lime/40')}>
                    <span>{tx(c.label)}</span><span className="text-xs text-muted">{c.hint}</span>
                  </button>
                </li>
              ))}
              {results.length === 0 && <li className="px-4 py-3 text-sm text-muted">No matches.</li>}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}
