import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '../services/api';
import { useFarm } from '../hooks/useFarm';
import { PageHeader, Panel, SimulatedBadge, StatCard } from '../components/UI';
import { cn, formatDateShort, formatInr, formatNumber, titleCase } from '../utils/format';
import { FarmGate, RecordForm, Records, Tag, today, useAction, useRecords, type Row } from './Records';

const usePlotOptions = (farmId: string) => {
  const { data } = useFarm(farmId);
  return ((data?.plots ?? []) as Row[]).map((p) => ({ value: p._id as string, label: `${p.name} — ${p.cropName}` }));
};

/* ───────────── Inventory ───────────── */
function Inventory({ farmId }: { farmId: string }) {
  const run = useAction();
  const [moving, setMoving] = useState<Row | null>(null);
  const [category, setCategory] = useState('');
  const { data: items = [] } = useRecords<Row[]>('/inventory', farmId);
  const { data: suppliers = [] } = useRecords<Row[]>('/suppliers', farmId);
  const { data: movements = [] } = useRecords<Row[]>('/inventory/movements', farmId);
  const categories = ['seed', 'fertilizer', 'supply', 'packaging', 'fuel', 'spare_part', 'harvest'];

  return (
    <div className="space-y-5">
      <PageHeader title="Smart Farm Inventory" description="Stock, batches, expiry, suppliers and movement history. Stock can never go below zero." />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Items" value={items.length} tone="forest" />
        <StatCard label="Inventory value" value={items.reduce((s, i) => s + i.stockValue, 0)} prefix="₹" tone="forest" />
        <StatCard label="Low stock" value={items.filter((i) => i.lowStock).length} tone="amber" />
        <StatCard label="Expiring in 30 days" value={items.filter((i) => i.expiringSoon).length} tone="danger" />
      </div>

      {moving && (
        <Panel title={`Stock movement: ${moving.name}`} subtitle={`${moving.quantity} ${moving.unit} in stock`}>
          <RecordForm
            submitLabel="Record movement" onCancel={() => setMoving(null)}
            fields={[
              { key: 'type', label: 'Direction', type: 'select', required: true, initial: 'in', options: [{ value: 'in', label: 'Stock in' }, { value: 'out', label: 'Stock out' }] },
              { key: 'quantity', label: 'Quantity', type: 'number', required: true, min: 0 },
              { key: 'unitCost', label: 'Unit cost ₹ (stock in)', type: 'number', min: 0 },
              { key: 'batchNo', label: 'Batch number' },
              { key: 'expiryDate', label: 'Expiry date', type: 'date' },
              { key: 'reason', label: 'Reason' },
              { key: 'recordExpense', label: 'Record purchase as expense', type: 'checkbox' },
            ]}
            onSubmit={async (v) => {
              const ok = await run(() => api.post(`/inventory/${moving._id}/movements`, v), 'Stock updated.');
              if (ok) setMoving(null);
              return ok;
            }}
          />
        </Panel>
      )}

      <div className="flex flex-wrap gap-2">
        {['', ...categories].map((c) => (
          <button key={c || 'all'} type="button" aria-pressed={category === c} onClick={() => setCategory(c)} className={cn(category === c ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')}>
            {c ? titleCase(c) : 'All'}
          </button>
        ))}
      </div>

      <Records title="Items" endpoint="/inventory" farmId={farmId} params={category ? { category } : undefined}
        fields={[
          { key: 'name', label: 'Name', required: true },
          { key: 'category', label: 'Category', type: 'select', required: true, initial: 'supply', options: categories },
          { key: 'unit', label: 'Unit', initial: 'kg' },
          { key: 'reorderLevel', label: 'Reorder level', type: 'number', min: 0, initial: 0 },
          { key: 'storageLocation', label: 'Storage location' },
          { key: 'supplierId', label: 'Supplier', type: 'select', options: suppliers.map((s) => ({ value: s._id, label: s.name })) },
        ]}
        columns={[
          { label: 'Item', render: (i) => <><strong>{i.name}</strong><div className="text-xs text-muted">{titleCase(i.category)} · {i.storageLocation || 'no location'}</div></> },
          { label: 'In stock', render: (i) => <span className="font-mono-num">{formatNumber(i.quantity, 1)} {i.unit}</span> },
          { label: 'Value', render: (i) => <span className="font-mono-num">{formatInr(i.stockValue)}</span> },
          { label: 'Batches', render: (i) => <div className="text-xs">{i.batches.map((b: Row) => <div key={b.batchNo}>{b.batchNo}: {b.quantity}{b.expiryDate && ` · exp ${formatDateShort(b.expiryDate)}`}</div>)}</div> },
          { label: 'Alerts', render: (i) => <div className="flex gap-1">{i.lowStock && <Tag tone="warn">Low</Tag>}{i.expiringSoon && <Tag tone="bad">Expiring</Tag>}</div> },
        ]}
        actions={(i) => <button type="button" className="ft-btn-secondary !py-1 !text-xs mr-1" onClick={() => setMoving(i)}>Stock in/out</button>}
      />

      <div className="grid lg:grid-cols-2 gap-5">
        <Records title="Suppliers" endpoint="/suppliers" farmId={farmId}
          fields={[{ key: 'name', label: 'Name', required: true }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email', type: 'email' }]}
          columns={[{ label: 'Name', render: (s) => s.name }, { label: 'Contact', render: (s) => [s.phone, s.email].filter(Boolean).join(' · ') }]} />
        <Panel title="Movement history">
          <ul className="text-xs divide-y divide-line dark:divide-darkline max-h-72 overflow-auto">
            {movements.map((m) => (
              <li key={m._id} className="py-1.5 flex justify-between gap-2">
                <span><Tag tone={m.type === 'in' ? 'good' : 'warn'}>{m.type}</Tag> {m.quantity} {m.itemId?.unit} {m.itemId?.name}{m.reason && ` — ${m.reason}`}</span>
                <span className="text-muted">{formatDateShort(m.createdAt)}</span>
              </li>
            ))}
            {movements.length === 0 && <li className="text-muted py-2">No movements yet.</li>}
          </ul>
        </Panel>
      </div>
    </div>
  );
}
export const InventoryPage = () => <FarmGate>{(id) => <Inventory farmId={id} />}</FarmGate>;

/* ───────────── Equipment ───────────── */
function Equipment({ farmId }: { farmId: string }) {
  const { data: equipment = [] } = useRecords<Row[]>('/equipment', farmId);
  const names = new Map(equipment.map((e) => [e._id, e.name]));
  const due = equipment.filter((e) => e.service?.overdue);
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Equipment" description="Machinery, usage, fuel, maintenance and straight-line depreciation. Logged costs appear in Expenses." />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard label="Equipment" value={equipment.length} tone="forest" />
        <StatCard label="Book value" value={equipment.reduce((s, e) => s + (e.depreciation?.bookValue ?? 0), 0)} prefix="₹" tone="forest" />
        <StatCard label="Annual depreciation" value={equipment.reduce((s, e) => s + (e.depreciation?.annual ?? 0), 0)} prefix="₹" tone="amber" />
        <StatCard label="Service overdue" value={due.length} tone={due.length ? 'danger' : 'forest'} sublabel={due.map((e) => e.name).join(', ')} />
      </div>
      <Records title="Register" endpoint="/equipment" farmId={farmId}
        fields={[
          { key: 'name', label: 'Name', required: true },
          { key: 'type', label: 'Type', type: 'select', required: true, initial: 'tractor', options: ['tractor', 'harvester', 'water_pump', 'sprayer', 'irrigation', 'solar_pump', 'drone', 'other'] },
          { key: 'status', label: 'Availability', type: 'select', required: true, initial: 'available', options: ['available', 'in_use', 'maintenance', 'retired'] },
          { key: 'purchaseCost', label: 'Purchase cost ₹', type: 'number', min: 0 },
          { key: 'salvageValue', label: 'Salvage value ₹', type: 'number', min: 0 },
          { key: 'usefulLifeYears', label: 'Useful life (years)', type: 'number', min: 1, initial: 10 },
          { key: 'purchaseDate', label: 'Purchase date', type: 'date', initial: today },
          { key: 'rentalCostPerDay', label: 'Rental cost ₹/day', type: 'number', min: 0 },
          { key: 'serviceIntervalDays', label: 'Service every (days)', type: 'number', min: 1 },
          { key: 'lastServiceDate', label: 'Last service', type: 'date' },
        ]}
        columns={[
          { label: 'Equipment', render: (e) => <><strong>{e.name}</strong><div className="text-xs text-muted">{titleCase(e.type)}</div></> },
          { label: 'Status', render: (e) => <Tag tone={e.status === 'available' ? 'good' : 'warn'}>{titleCase(e.status)}</Tag> },
          { label: 'Book value', render: (e) => <span className="font-mono-num">{formatInr(e.depreciation?.bookValue)}</span> },
          { label: 'Next service', render: (e) => e.service?.nextDue ? <Tag tone={e.service.overdue ? 'bad' : e.service.daysLeft < 14 ? 'warn' : 'muted'}>{formatDateShort(e.service.nextDue)}</Tag> : '—' },
        ]} />
      <Records title="Usage, fuel and maintenance log" endpoint="/equipment-logs" farmId={farmId} editable={false}
        fields={[
          { key: 'equipmentId', label: 'Equipment', type: 'select', required: true, options: equipment.map((e) => ({ value: e._id, label: e.name })) },
          { key: 'kind', label: 'Entry', type: 'select', required: true, initial: 'usage', options: ['usage', 'fuel', 'maintenance', 'repair', 'rental'] },
          { key: 'date', label: 'Date', type: 'date', initial: today },
          { key: 'hours', label: 'Hours used', type: 'number', min: 0 },
          { key: 'fuelLiters', label: 'Diesel (L)', type: 'number', min: 0 },
          { key: 'cost', label: 'Cost ₹', type: 'number', min: 0 },
          { key: 'notes', label: 'Notes' },
        ]}
        columns={[
          { label: 'Date', render: (l) => formatDateShort(l.date) }, { label: 'Equipment', render: (l) => names.get(l.equipmentId) },
          { label: 'Entry', render: (l) => titleCase(l.kind) }, { label: 'Hours', render: (l) => l.hours },
          { label: 'Fuel L', render: (l) => l.fuelLiters }, { label: 'Cost', render: (l) => formatInr(l.cost) },
        ]} />
    </div>
  );
}
export const EquipmentPage = () => <FarmGate>{(id) => <Equipment farmId={id} />}</FarmGate>;

/* ───────────── Tasks: Kanban and calendar ───────────── */
const COLUMNS = ['todo', 'in_progress', 'done'] as const;

function Tasks({ farmId }: { farmId: string }) {
  const run = useAction();
  const [view, setView] = useState<'board' | 'calendar'>('board');
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [dragged, setDragged] = useState<string | null>(null);
  const { data: tasks = [] } = useRecords<Row[]>('/tasks', farmId);
  const { data: workers = [] } = useRecords<Row[]>('/workers', farmId);
  const { data: items = [] } = useRecords<Row[]>('/inventory', farmId);
  const plots = usePlotOptions(farmId);
  const names = new Map(workers.map((w) => [w._id, w.name]));
  const move = (taskId: string, status: string) => run(() => api.patch(`/tasks/${taskId}`, { status }));
  const open = tasks.filter((x) => x.status !== 'done');
  const workload = workers.map((w) => ({ name: w.name, open: open.filter((x) => x.assigneeIds.includes(w._id)).length, done: tasks.filter((x) => x.status === 'done' && x.assigneeIds.includes(w._id)).length }));
  const days = Array.from({ length: new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate() }, (_, i) => i + 1);
  const key = (d: number) => `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

  return (
    <div className="space-y-5">
      <PageHeader title="Farm Tasks" description="Assign sowing, irrigation, harvest, maintenance and transport work. Completing a task consumes its supplies."
        actions={<>{(['board', 'calendar'] as const).map((v) => <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)} className={view === v ? 'ft-btn-primary' : 'ft-btn-secondary'}>{titleCase(v)}</button>)}</>} />

      <Panel title="New task">
        <RecordForm submitLabel="Add"
          fields={[
            { key: 'title', label: 'Title', required: true },
            { key: 'type', label: 'Type', type: 'select', required: true, initial: 'other', options: ['sowing', 'irrigation', 'harvesting', 'maintenance', 'transport', 'other'] },
            { key: 'dueDate', label: 'Due date', type: 'date', required: true, initial: today },
            { key: 'recurrence', label: 'Repeats', type: 'select', required: true, initial: 'none', options: ['none', 'daily', 'weekly', 'monthly'] },
            { key: 'plotId', label: 'Plot', type: 'select', options: plots },
            { key: 'assigneeIds', label: 'Assign to', type: 'multi', options: workers.map((w) => ({ value: w._id, label: w.name })) },
            { key: 'itemId', label: 'Consumes item', type: 'select', options: items.map((i) => ({ value: i._id, label: `${i.name} (${i.quantity} ${i.unit})` })) },
            { key: 'itemQty', label: 'Quantity consumed', type: 'number', min: 0 },
          ]}
          onSubmit={({ itemId, itemQty, ...v }) => run(() => api.post('/tasks', { farmId, ...v, consumables: itemId && itemQty ? [{ itemId, quantity: itemQty }] : [] }), 'Task added.')} />
      </Panel>

      {view === 'board' ? (
        <div className="grid md:grid-cols-3 gap-4">
          {COLUMNS.map((status, column) => (
            <section key={status} aria-label={titleCase(status)} className="ft-panel p-3 space-y-2 min-h-[220px]"
              onDragOver={(e) => e.preventDefault()} onDrop={() => dragged && void move(dragged, status)}>
              <h3 className="text-sm font-semibold">{titleCase(status)} <span className="text-muted">({tasks.filter((x) => x.status === status).length})</span></h3>
              {tasks.filter((x) => x.status === status).map((task) => (
                <article key={task._id} draggable={!task.completedAt} onDragStart={() => setDragged(task._id)}
                  className="rounded-md border border-line dark:border-darkline p-3 bg-sand/40 dark:bg-darkbg text-xs space-y-1.5 cursor-grab">
                  <div className="font-semibold text-sm">{task.title}</div>
                  <div className="text-muted">{titleCase(task.type)} · due {formatDateShort(task.dueDate)}{task.recurrence !== 'none' && ` · ${task.recurrence}`}</div>
                  <div className="text-muted">{task.assigneeIds.map((a: string) => names.get(a)).filter(Boolean).join(', ') || 'Unassigned'}</div>
                  <div className="flex gap-1">
                    {!task.completedAt && column > 0 && <button type="button" aria-label={`Move ${task.title} back`} className="border border-line rounded p-0.5" onClick={() => void move(task._id, COLUMNS[column - 1])}><ChevronLeft className="w-3.5 h-3.5" /></button>}
                    {!task.completedAt && column < 2 && <button type="button" aria-label={`Move ${task.title} forward`} className="border border-line rounded p-0.5" onClick={() => void move(task._id, COLUMNS[column + 1])}><ChevronRight className="w-3.5 h-3.5" /></button>}
                    <button type="button" className="ml-auto text-danger underline" onClick={() => confirm('Delete this task?') && void run(() => api.delete(`/tasks/${task._id}`))}>Delete</button>
                  </div>
                </article>
              ))}
            </section>
          ))}
        </div>
      ) : (
        <Panel title={month.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })}
          actions={<div className="flex gap-1">
            <button type="button" aria-label="Previous month" className="ft-btn-secondary !p-1.5" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="w-4 h-4" /></button>
            <button type="button" aria-label="Next month" className="ft-btn-secondary !p-1.5" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="w-4 h-4" /></button>
          </div>}>
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
            {days.map((d) => (
              <div key={d} className="rounded border border-line dark:border-darkline p-1.5 min-h-[72px] text-[11px]">
                <div className="font-mono-num text-muted">{d}</div>
                {tasks.filter((x) => x.dueDate.slice(0, 10) === key(d)).map((x) => <div key={x._id} className={cn('mt-1 rounded px-1 py-0.5', x.status === 'done' ? 'line-through text-muted' : 'bg-lime/40')}>{x.title}</div>)}
              </div>
            ))}
          </div>
        </Panel>
      )}

      {workload.length > 0 && (
        <Panel title="Workload by worker">
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={workload}><CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="name" tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                <Bar dataKey="open" name="Open" fill="#E6A23C" /><Bar dataKey="done" name="Done" fill="#738A52" /></BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      )}
    </div>
  );
}
export const TasksPage = () => <FarmGate>{(id) => <Tasks farmId={id} />}</FarmGate>;

/* ───────────── Workforce ───────────── */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function Workforce({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: workers = [] } = useRecords<Row[]>('/workers', farmId);
  const { data: attendance = [] } = useRecords<Row[]>('/attendance', farmId);
  const names = new Map(workers.map((w) => [w._id, w.name]));
  const unposted = attendance.filter((a) => !a.postedToExpenses).reduce((s, a) => s + (a.wage ?? 0), 0);
  return (
    <div className="space-y-5">
      <PageHeader title="Farm Workforce" description="Workers, availability, attendance, hours and wages. Phone numbers and wages are visible only to people who can edit the farm."
        actions={<button type="button" className="ft-btn-accent" disabled={!unposted} onClick={() => void run(() => api.post('/attendance/post-wages', { farmId }), 'Wages added to expenses.')}>Post {formatInr(unposted)} wages to expenses</button>} />
      <Records title="Workers" endpoint="/workers" farmId={farmId}
        fields={[
          { key: 'name', label: 'Name', required: true }, { key: 'phone', label: 'Phone' }, { key: 'role', label: 'Role' },
          { key: 'dailyWage', label: 'Daily wage ₹', type: 'number', min: 0 },
          { key: 'employment', label: 'Employment', type: 'select', required: true, initial: 'daily', options: ['permanent', 'seasonal', 'daily'] },
          { key: 'availableDays', label: 'Available days', type: 'multi', initial: ['1', '2', '3', '4', '5', '6'], options: WEEKDAYS.map((label, i) => ({ value: String(i), label })) },
          { key: 'active', label: 'Active', type: 'checkbox', initial: true },
        ]}
        extraBody={(v) => ({ ...v, availableDays: (v.availableDays ?? []).map(Number) })}
        columns={[
          { label: 'Worker', render: (w) => <><strong>{w.name}</strong><div className="text-xs text-muted">{w.role || '—'} · {titleCase(w.employment)}</div></> },
          { label: 'Phone', render: (w) => w.phone ?? 'Hidden' },
          { label: 'Wage', render: (w) => (w.dailyWage === undefined ? 'Hidden' : formatInr(w.dailyWage)) },
          { label: 'Available', render: (w) => <span className="text-xs">{w.availableDays.map((d: number) => WEEKDAYS[d]).join(' ')}</span> },
          { label: 'Status', render: (w) => <Tag tone={w.active ? 'good' : 'muted'}>{w.active ? 'Active' : 'Inactive'}</Tag> },
        ]} />
      <Records title="Attendance" endpoint="/attendance" farmId={farmId} editable={false}
        fields={[
          { key: 'workerId', label: 'Worker', type: 'select', required: true, options: workers.map((w) => ({ value: w._id, label: w.name })) },
          { key: 'date', label: 'Date', type: 'date', required: true, initial: today },
          { key: 'status', label: 'Attendance', type: 'select', required: true, initial: 'present', options: ['present', 'half', 'absent'] },
          { key: 'hours', label: 'Hours', type: 'number', min: 0, max: 24, initial: 8 },
        ]}
        columns={[
          { label: 'Date', render: (a) => formatDateShort(a.date) }, { label: 'Worker', render: (a) => names.get(a.workerId) },
          { label: 'Attendance', render: (a) => titleCase(a.status) }, { label: 'Hours', render: (a) => a.hours },
          { label: 'Wage', render: (a) => (a.wage === undefined ? 'Hidden' : formatInr(a.wage)) },
          { label: 'Expense', render: (a) => (a.postedToExpenses ? <Tag tone="good">Posted</Tag> : <Tag>Pending</Tag>) },
        ]} />
    </div>
  );
}
export const WorkforcePage = () => <FarmGate>{(id) => <Workforce farmId={id} />}</FarmGate>;

/* ───────────── Reservoirs ───────────── */
function Gauge({ row }: { row: Row }) {
  const pct = Math.round((row.levelLiters / row.capacityLiters) * 100);
  return (
    <div className="relative h-32 w-full rounded-md border-2 border-water overflow-hidden bg-sand dark:bg-darkbg" role="img" aria-label={`${row.name} is ${pct}% full`}>
      <div className="absolute bottom-0 inset-x-0 bg-water/70 transition-[height] duration-700" style={{ height: `${pct}%` }} />
      <div className="absolute inset-0 grid place-items-center text-center">
        <div><div className="font-mono-num text-xl font-bold">{pct}%</div><div className="text-[11px]">{formatNumber(row.levelLiters)} L</div></div>
      </div>
    </div>
  );
}

function Reservoirs({ farmId }: { farmId: string }) {
  const run = useAction();
  const { data: rows = [] } = useRecords<Row[]>('/reservoirs', farmId);
  const plots = usePlotOptions(farmId);
  const [selected, setSelected] = useState('');
  const [inputs, setInputs] = useState({ demandLiters: 5000, rainfallMm: 0, temperatureC: 32 });
  const current = rows.find((r) => r._id === selected) ?? rows[0];
  const { data: forecast } = useRecords<Row>(`/reservoirs/${current?._id}/forecast`, current ? farmId : null, {
    demandLiters: String(inputs.demandLiters), temperatureC: String(inputs.temperatureC), days: '30',
  });

  return (
    <div className="space-y-5">
      <PageHeader title="Water Reservoirs" description="New level = previous level + inflow − outflow − losses. Levels never go below zero; excess spills over." badge={<SimulatedBadge />} />
      {rows.length > 0 && (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {rows.map((r) => (
            <button key={r._id} type="button" aria-pressed={current?._id === r._id} onClick={() => setSelected(r._id)} className={cn('ft-panel p-3 text-left', current?._id === r._id && 'ring-2 ring-forest dark:ring-lime')}>
              <Gauge row={r} />
              <div className="mt-2 text-sm font-semibold">{r.name}</div>
              <div className="text-xs text-muted">{titleCase(r.type)} · pump {r.pumpOn ? 'on' : 'off'}</div>
            </button>
          ))}
        </div>
      )}
      {current && (
        <Panel title={`Simulate ${current.name}`} subtitle={forecast?.shortageInDays ? `Water shortage expected on day ${forecast.shortageInDays}` : 'No shortage expected in 30 days'}
          actions={<button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.patch(`/reservoirs/${current._id}`, { pumpOn: !current.pumpOn }))}>Turn pump {current.pumpOn ? 'off' : 'on'}</button>}>
          <div className="flex flex-wrap items-end gap-3 mb-4">
            {([['demandLiters', 'Daily demand (L)'], ['rainfallMm', 'Rain today (mm)'], ['temperatureC', 'Temperature °C']] as const).map(([k, label]) => (
              <label key={k} className="text-xs">{label}<input type="number" value={inputs[k]} onChange={(e) => setInputs({ ...inputs, [k]: Number(e.target.value) })} className="ft-input block !w-36" /></label>
            ))}
            <button type="button" className="ft-btn-primary" onClick={() => void run(() => api.post(`/reservoirs/${current._id}/step`, inputs), 'Advanced one day.')}>Advance one day</button>
          </div>
          <div className="h-[220px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={forecast?.series ?? []}><CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis width={70} tick={{ fontSize: 11 }} /><Tooltip />
                <Line dataKey="level" name="Forecast level (L)" stroke="#4C9ED9" dot={false} strokeWidth={2} /></LineChart>
            </ResponsiveContainer>
          </div>
          {current.history.length > 0 && (() => {
            const h = current.history[current.history.length - 1];
            return <p className="text-xs text-muted font-mono-num">Last day: +{h.inflow} inflow, −{h.outflow} used, −{h.evaporation} evaporation, −{h.leakage} leakage, {h.overflow} overflow, {h.shortfall} short (litres)</p>;
          })()}
        </Panel>
      )}
      <Records title="Water sources" endpoint="/reservoirs" farmId={farmId}
        fields={[
          { key: 'name', label: 'Name', required: true },
          { key: 'type', label: 'Type', type: 'select', required: true, initial: 'tank', options: ['pond', 'tank', 'well', 'borewell', 'rainwater', 'irrigation'] },
          { key: 'capacityLiters', label: 'Capacity (L)', type: 'number', required: true, min: 1 },
          { key: 'levelLiters', label: 'Current level (L)', type: 'number', min: 0 },
          { key: 'surfaceAreaM2', label: 'Open surface (m²)', type: 'number', min: 0 },
          { key: 'catchmentAreaM2', label: 'Rain catchment (m²)', type: 'number', min: 0 },
          { key: 'leakageLitersPerDay', label: 'Leakage (L/day)', type: 'number', min: 0 },
          { key: 'rechargeLitersPerDay', label: 'Recharge (L/day)', type: 'number', min: 0 },
          { key: 'pumpRateLpm', label: 'Pump rate (L/min)', type: 'number', min: 0, initial: 200 },
          { key: 'allocPlot', label: 'Allocate to plot', type: 'select', options: plots },
          { key: 'allocPercent', label: 'Allocation %', type: 'number', min: 0, max: 100 },
        ]}
        extraBody={({ allocPlot, allocPercent, ...v }) => (allocPlot ? { ...v, allocations: [{ plotId: allocPlot, percent: allocPercent ?? 100 }] } : v)}
        columns={[
          { label: 'Name', render: (r) => r.name }, { label: 'Capacity', render: (r) => `${formatNumber(r.capacityLiters)} L` },
          { label: 'Level', render: (r) => `${formatNumber(r.levelLiters)} L` },
          { label: 'Allocation', render: (r) => r.allocations.map((a: Row) => `${plots.find((p) => p.value === a.plotId)?.label ?? 'Plot'} ${a.percent}%`).join(', ') || '—' },
        ]} />
    </div>
  );
}
export const ReservoirsPage = () => <FarmGate>{(id) => <Reservoirs farmId={id} />}</FarmGate>;

/* ───────────── Harvest ───────────── */
function Harvest({ farmId }: { farmId: string }) {
  const { data: plan = [] } = useRecords<Row[]>('/harvests/plan', farmId);
  const { data: accuracy } = useRecords<Row>('/harvests/accuracy', farmId);
  const plots = usePlotOptions(farmId);
  const m = accuracy?.metrics;
  return (
    <div className="space-y-5">
      <PageHeader title="Smart Harvest Planner" description="Maturity dates, readiness, labour, machinery, storage and transport. Record real harvests to check the estimates." badge={<SimulatedBadge label="Estimated Indicators" />} />
      <Panel title="Harvest calendar" subtitle="Labour and logistics are planning assumptions: 50 kg bags, 3 tonne trips, hand-harvest days per acre by crop.">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-[11px] font-mono uppercase text-muted border-b border-line dark:border-darkline">
              {['Plot', 'Maturity', 'Readiness', 'Expected', 'Person-days', 'Machinery', 'Bags', 'Trips'].map((h) => <th key={h} className="py-2 pr-3">{h}</th>)}
            </tr></thead>
            <tbody className="divide-y divide-line dark:divide-darkline">
              {plan.map((p) => (
                <tr key={p.plotId}>
                  <td className="py-2 pr-3"><strong>{p.plotName}</strong><div className="text-xs text-muted">{p.cropName}</div></td>
                  <td className="py-2 pr-3">{formatDateShort(p.expectedHarvestAt)}</td>
                  <td className="py-2 pr-3"><Tag tone={p.readinessScore >= 85 ? 'good' : p.readinessScore >= 60 ? 'warn' : 'muted'}>{p.readinessScore}/100</Tag><div className="text-[11px] text-muted">{p.reasons.join(' ')}</div></td>
                  <td className="py-2 pr-3 font-mono-num">{formatNumber(p.expectedYieldKg)} kg</td>
                  <td className="py-2 pr-3">{p.labourPersonDays}</td><td className="py-2 pr-3">{p.machinery}</td>
                  <td className="py-2 pr-3">{p.storageBags50kg}</td><td className="py-2">{p.transportTrips3t}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {plan.length === 0 && <p className="text-sm text-muted py-3">Add plots to plan a harvest.</p>}
        </div>
      </Panel>
      <Records title="Actual harvests" endpoint="/harvests" farmId={farmId}
        fields={[
          { key: 'plotId', label: 'Plot', type: 'select', required: true, createOnly: true, options: plots },
          { key: 'harvestDate', label: 'Harvest date', type: 'date', required: true, initial: today },
          { key: 'actualYieldKg', label: 'Actual yield (kg)', type: 'number', required: true, min: 0 },
          { key: 'postHarvestCost', label: 'Post-harvest cost ₹', type: 'number', min: 0 },
          { key: 'storageLocation', label: 'Storage location' },
          { key: 'transport', label: 'Transport' },
          { key: 'addToInventory', label: 'Add produce to inventory', type: 'checkbox', createOnly: true, initial: true },
        ]}
        columns={[
          { label: 'Date', render: (h) => formatDateShort(h.harvestDate) }, { label: 'Crop', render: (h) => h.cropName },
          { label: 'Actual', render: (h) => `${formatNumber(h.actualYieldKg)} kg` }, { label: 'Estimated', render: (h) => `${formatNumber(h.estimatedYieldKg)} kg` },
          { label: 'Storage', render: (h) => h.storageLocation || '—' }, { label: 'Cost', render: (h) => formatInr(h.postHarvestCost) },
        ]} />
      <Panel title="Estimate accuracy" subtitle="Computed only from harvests you have recorded.">
        {!m ? <p className="text-sm text-muted">No recorded harvests yet, so there is no accuracy to report.</p> : (
          <>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
              <StatCard label="Harvests" value={m.n} /><StatCard label="Mean absolute error" value={m.mae} suffix=" kg" />
              <StatCard label="Root mean squared error" value={m.rmse} suffix=" kg" /><StatCard label="Average bias" value={m.bias} suffix=" kg" />
            </div>
            <div className="h-[220px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={accuracy.points}><CartesianGrid strokeDasharray="3 3" strokeOpacity={0.2} /><XAxis dataKey="cropName" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                  <Bar dataKey="estimated" name="Estimated" fill="#738A52" /><Bar dataKey="actual" name="Actual" fill="#4C9ED9" /></BarChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
export const HarvestPage = () => <FarmGate>{(id) => <Harvest farmId={id} />}</FarmGate>;
