/** Config-driven list, create, edit and delete for farm-owned records. */
import { useState, type FormEvent, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Trash2 } from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import { toast } from '../stores/toastStore';
import { EmptyState, ErrorState, LoadingScreen, Panel } from '../components/UI';
import { useTx } from '../locales/useTx';
import { cn, titleCase } from '../utils/format';

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Row = Record<string, any>;
export type Option = string | { value: string; label: string };

export interface Field {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'textarea' | 'multi' | 'email';
  options?: Option[];
  required?: boolean;
  min?: number;
  max?: number;
  initial?: unknown;
  /** Shown only while creating. */
  createOnly?: boolean;
}

export interface Column { label: string; render: (row: Row) => ReactNode }

const optionValue = (o: Option) => (typeof o === 'string' ? o : o.value);
const optionLabel = (o: Option) => (typeof o === 'string' ? titleCase(o) : o.label);
export const today = () => new Date().toISOString().slice(0, 10);

export function useRecords<T = Row>(endpoint: string, farmId: string | null, params: Record<string, string> = {}) {
  return useQuery({
    queryKey: ['records', endpoint, farmId, params],
    queryFn: async () => (await api.get(endpoint, { params: { farmId, ...params } })).data.data as T,
    enabled: Boolean(farmId),
  });
}

/** Actions can affect other modules (stock, expenses), so refresh everything that may show them. */
export function useReload() {
  const qc = useQueryClient();
  return () => ['records', 'expenses', 'expense-summary', 'budgets', 'dashboard-summary', 'farm-detail'].forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
}

export function useAction() {
  const reload = useReload();
  return async (action: () => Promise<unknown>, success?: string) => {
    try {
      await action();
      if (success) toast('success', success);
      return true;
    } catch (err) {
      // Failed writes already raise a toast in the API client; reads do not.
      if (!(err as { config?: unknown }).config) toast('danger', getErrorMessage(err));
      return false;
    } finally {
      reload();
    }
  };
}

export function FarmGate({ children }: { children: (farmId: string) => ReactNode }) {
  const { selectedFarmId } = useUIStore();
  if (!selectedFarmId) return <EmptyState title="Select a farm" description="Choose a farm from the top bar first." />;
  return <>{children(selectedFarmId)}</>;
}

function initialValues(fields: Field[], row?: Row): Row {
  return Object.fromEntries(
    fields.map((f) => {
      let value = row ? row[f.key] : typeof f.initial === 'function' ? f.initial() : f.initial;
      if (f.type === 'date' && value) value = String(value).slice(0, 10);
      if (value === undefined || value === null) value = f.type === 'checkbox' ? false : f.type === 'multi' ? [] : '';
      return [f.key, value];
    })
  );
}

export function RecordForm({ fields, row, submitLabel, onSubmit, onCancel }: {
  fields: Field[]; row?: Row; submitLabel: string; onSubmit: (values: Row) => Promise<boolean>; onCancel?: () => void;
}) {
  const tx = useTx();
  const [values, setValues] = useState(() => initialValues(fields, row));
  const [busy, setBusy] = useState(false);
  const set = (key: string, v: unknown) => setValues((s) => ({ ...s, [key]: v }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const body = Object.fromEntries(
      fields
        .filter((f) => !(row && f.createOnly))
        // Empty optional fields are left out so server defaults apply.
        .filter((f) => values[f.key] !== '' || (row && f.type === 'select'))
        .map((f) => [f.key, f.type === 'number' ? Number(values[f.key]) : values[f.key]])
    );
    const ok = await onSubmit(body);
    setBusy(false);
    if (ok && !row) setValues(initialValues(fields));
  };

  return (
    <form onSubmit={submit} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
      {fields.filter((f) => !(row && f.createOnly)).map((f) => {
        const common = { id: f.key, 'aria-label': tx(f.label), required: f.required, value: values[f.key] as string, className: 'ft-input block' };
        if (f.type === 'checkbox') {
          return (
            <label key={f.key} className="flex items-center gap-2 text-xs pb-2">
              <input type="checkbox" checked={Boolean(values[f.key])} onChange={(e) => set(f.key, e.target.checked)} className="accent-forest" /> {tx(f.label)}
            </label>
          );
        }
        return (
          <label key={f.key} className={cn('text-xs', f.type === 'textarea' && 'sm:col-span-2')}>
            {tx(f.label)}
            {f.type === 'select' ? (
              <select {...common} onChange={(e) => set(f.key, e.target.value)}>
                {!f.required && <option value="">—</option>}
                {f.required && !values[f.key] && <option value="">Choose…</option>}
                {f.options?.map((o) => <option key={optionValue(o)} value={optionValue(o)}>{optionLabel(o)}</option>)}
              </select>
            ) : f.type === 'multi' ? (
              <select multiple {...common} value={values[f.key] as string[]} className="ft-input block h-20"
                onChange={(e) => set(f.key, [...e.target.selectedOptions].map((o) => o.value))}>
                {f.options?.map((o) => <option key={optionValue(o)} value={optionValue(o)}>{optionLabel(o)}</option>)}
              </select>
            ) : f.type === 'textarea' ? (
              <textarea {...common} rows={2} onChange={(e) => set(f.key, e.target.value)} />
            ) : (
              <input {...common} type={f.type ?? 'text'} min={f.min} max={f.max} step={f.type === 'number' ? 'any' : undefined}
                onChange={(e) => set(f.key, e.target.value)} />
            )}
          </label>
        );
      })}
      <div className="flex gap-2">
        <button type="submit" disabled={busy} className="ft-btn-primary">{tx(submitLabel)}</button>
        {onCancel && <button type="button" className="ft-btn-secondary" onClick={onCancel}>{tx('Cancel')}</button>}
      </div>
    </form>
  );
}

export function Records({ title, subtitle, endpoint, farmId, fields, columns, params, extraBody, actions, editable = true, emptyText }: {
  title: string;
  subtitle?: string;
  endpoint: string;
  farmId: string;
  fields?: Field[];
  columns: Column[];
  params?: Record<string, string>;
  /** Turns form values into the request body. */
  extraBody?: (values: Row) => Row;
  actions?: (row: Row) => ReactNode;
  editable?: boolean;
  emptyText?: string;
}) {
  const { data: rows = [], isLoading, error, refetch } = useRecords<Row[]>(endpoint, farmId, params);
  const run = useAction();
  const [editing, setEditing] = useState<Row | null>(null);

  if (error) return <ErrorState message={getErrorMessage(error)} onRetry={() => void refetch()} />;
  if (isLoading) return <LoadingScreen />;

  const body = (values: Row) => (extraBody ? extraBody(values) : values);

  return (
    <Panel title={title} subtitle={subtitle}>
      {fields && (
        <div className="mb-4 pb-4 border-b border-line dark:border-darkline">
          {editing ? (
            <RecordForm key={editing._id} fields={fields} row={editing} submitLabel="Save Changes" onCancel={() => setEditing(null)}
              onSubmit={async (v) => {
                const ok = await run(() => api.patch(`${endpoint}/${editing._id}`, body(v)), 'Saved.');
                if (ok) setEditing(null);
                return ok;
              }} />
          ) : (
            <RecordForm key="new" fields={fields} submitLabel="Add" onSubmit={(v) => run(() => api.post(endpoint, { farmId, ...body(v) }), 'Added.')} />
          )}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{emptyText ?? 'No data yet.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">
                {columns.map((c) => <th key={c.label} className="py-2 pr-3">{c.label}</th>)}
                <th />
              </tr>
            </thead>
            <tbody className="divide-y divide-line dark:divide-darkline">
              {rows.map((row) => (
                <tr key={row._id} className="align-top">
                  {columns.map((c) => <td key={c.label} className="py-2 pr-3">{c.render(row)}</td>)}
                  <td className="py-2 text-right whitespace-nowrap">
                    {actions?.(row)}
                    {fields && editable && (
                      <button type="button" aria-label="Edit" className="p-1 align-middle" onClick={() => setEditing(row)}><Pencil className="w-4 h-4" /></button>
                    )}
                    <button type="button" aria-label="Delete" className="p-1 align-middle text-danger"
                      onClick={() => confirm('Delete this record?') && void run(() => api.delete(`${endpoint}/${row._id}`))}>
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export const Tag = ({ tone = 'muted', children }: { tone?: 'muted' | 'good' | 'warn' | 'bad'; children: ReactNode }) => (
  <span className={cn('ft-badge', {
    muted: 'border-line dark:border-darkline text-muted',
    good: 'border-olive text-forest dark:text-lime',
    warn: 'border-amber text-amber',
    bad: 'border-danger text-danger',
  }[tone])}>{children}</span>
);
