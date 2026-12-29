import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, Panel, StatCard } from '../components/UI';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { useUIStore } from '../stores/uiStore';
import { cn } from '../utils/format';
import { RecordForm, Tag, useAction, useRecords, type Row } from './Records';
import { Table, usePlotOptions } from './shared';

const moment = (v: string) => new Date(v).toLocaleString('en-IN');
const useGet = <T,>(url: string) => useQuery({ queryKey: ['records', url], queryFn: async () => (await api.get(url)).data.data as T });
const PERMISSIONS = [{ value: 'view', label: 'Viewer' }, { value: 'comment', label: 'Agricultural expert (comment)' }, { value: 'edit', label: 'Editor' }];

function Invitations() {
  const run = useAction();
  const setFarm = useUIStore((s) => s.setSelectedFarmId);
  const { data = [] } = useGet<Row[]>('/collaboration/invitations/mine');
  if (!data.length) return null;
  return (
    <Panel title="Invitations for you">
      {data.map((i) => (
        <div key={i._id} className="flex flex-wrap justify-between gap-2 text-sm py-1"><span>{i.farmName} — {i.permission} access</span>
          <button type="button" className="ft-btn-primary !py-1 !text-xs" onClick={() => void run(async () => { const r = await api.post(`/collaboration/invitations/${i._id}/accept`); setFarm(r.data.data.farmId); }, 'Farm added.')}>Accept</button></div>
      ))}
    </Panel>
  );
}

function Sharing({ farmId }: { farmId: string }) {
  const run = useAction();
  const role = useAuthStore((s) => s.user?.role);
  const plots = usePlotOptions(farmId);
  const { data } = useRecords<Row>('/collaboration', farmId);
  if (!data) return null;
  return (
    <>
      {data.isOwner && (
        <>
          <Panel title="Invite a collaborator" subtitle="They accept after signing in with the invited email address.">
            <RecordForm submitLabel="Invite" fields={[{ key: 'email', label: 'Email', type: 'email', required: true }, { key: 'permission', label: 'Role', type: 'select', required: true, initial: 'view', options: PERMISSIONS }]} onSubmit={(v) => run(() => api.post('/collaboration/invitations', { farmId, ...v }), 'Invitation created.')} />
            <Table head={['Email', 'Role', 'Status', '']} rows={data.invitations.map((i: Row) => [i.email, i.permission, <Tag>{i.status}</Tag>, i.status === 'pending' ? <button type="button" className="text-xs underline text-danger" onClick={() => void run(() => api.delete(`/collaboration/invitations/${i._id}`))}>Revoke</button> : null])} />
          </Panel>
          <Panel title="People with access">
            <Table head={['Name', 'Permission', '']} rows={data.members.map((m: Row) => [m.name, PERMISSIONS.find((p) => p.value === m.permission)?.label, <button type="button" className="text-xs underline text-danger" onClick={() => confirm(`Remove ${m.name}?`) && void run(() => api.delete(`/farms/${farmId}/shares/${m.userId}`), 'Access removed.')}>Remove</button>])} />
          </Panel>
          <Panel title="Read-only links" subtitle="Anyone with a link can view until it expires or you revoke it.">
            <RecordForm submitLabel="Create link" fields={[{ key: 'label', label: 'Label', required: true }, { key: 'plotIds', label: 'Plots (empty = all)', type: 'multi', options: plots }, { key: 'expiresInDays', label: 'Days valid', type: 'number', min: 1, max: 90, initial: 7 }, { key: 'includeScenarios', label: 'Include disaster comparisons', type: 'checkbox' }]} onSubmit={(v) => run(() => api.post('/collaboration/links', { farmId, ...v }), 'Link created.')} />
            <Table head={['Label', 'Expires', 'Link', '']} rows={data.links.map((l: Row) => {
              const dead = l.revoked || new Date(l.expiresAt) < new Date();
              return [l.label, moment(l.expiresAt), dead ? <Tag tone="bad">Inactive</Tag> : <a className="underline text-xs" href={`/shared/${l.token}`} target="_blank" rel="noreferrer">{`${location.origin}/shared/${l.token.slice(0, 8)}…`}</a>, dead ? null : <button type="button" className="text-xs underline text-danger" onClick={() => void run(() => api.delete(`/collaboration/links/${l._id}`))}>Revoke</button>];
            })} />
          </Panel>
        </>
      )}
      <Panel title="Comments on farm conditions">
        {data.canComment ? (
          <RecordForm submitLabel="Post" fields={[{ key: 'body', label: 'Comment', type: 'textarea', required: true }, { key: 'plotId', label: 'Plot', type: 'select', options: plots }, ...(role !== 'farmer' ? [{ key: 'kind', label: 'Type', type: 'select' as const, required: true, initial: 'annotation', options: ['annotation', 'comment'] }] : [])]} onSubmit={(v) => run(() => api.post('/collaboration/comments', { farmId, ...v }))} />
        ) : <p className="text-sm text-muted">You have view-only access.</p>}
        <ul className="mt-3 space-y-2">{data.comments.map((c: Row) => <li key={c._id} className={cn('text-sm border-l-2 pl-3', c.kind === 'annotation' ? 'border-olive' : 'border-line dark:border-darkline')}><span className="text-xs text-muted">{c.authorName}{c.kind === 'annotation' ? ' · expert annotation' : ''} · {plots.find((p) => p.value === c.plotId)?.label ?? 'Whole farm'} · {moment(c.createdAt)}</span><div>{c.body}</div></li>)}</ul>
      </Panel>
      <Panel title="Activity"><Table head={['When', 'Who', 'What']} rows={data.activity.map((a: Row) => [moment(a.createdAt), a.actorName, `${a.action} ${a.detail}`])} /></Panel>
    </>
  );
}

export function CollaboratePage() {
  const farmId = useUIStore((s) => s.selectedFarmId);
  return (
    <div className="space-y-5">
      <PageHeader title="Collaboration" description="Share your digital farm with family, advisers and experts." />
      <Invitations />
      {farmId ? <Sharing farmId={farmId} /> : <p className="text-sm text-muted">Select a farm to manage sharing.</p>}
    </div>
  );
}

export function LearnPage() {
  const run = useAction();
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const { data } = useGet<Row>('/learning');
  const { data: board = [] } = useGet<Row[]>('/learning/leaderboard');
  if (!data) return null;
  return (
    <div className="space-y-5">
      <PageHeader title="Learning Missions" description="A game for practice. Achievements come from simulated outcomes and are not farming or financial advice." />
      <div className="grid grid-cols-2 gap-4"><StatCard label="Experience" value={data.xp} suffix=" XP" tone="forest" sublabel={`Next level at ${data.nextAt} XP`} /><StatCard label={`Level: ${data.title}`} value={data.level} tone="amber" /></div>
      <Panel title="Missions and achievements">
        <div className="grid sm:grid-cols-2 gap-3">
          {data.achievements.map((a: Row) => (
            <div key={a.key} className={cn('rounded-md border p-3', a.earnedAt ? 'border-olive' : 'border-line dark:border-darkline')}>
              <div className="font-semibold text-sm">{a.title} {a.earnedAt && <Tag tone="good">Earned</Tag>}</div>
              <p className="text-xs text-muted">{a.rule}</p>
              <progress className="w-full accent-forest" value={a.earnedAt ? a.target : a.progress} max={a.target} aria-label={`${a.title} progress`} />
            </div>
          ))}
        </div>
      </Panel>
      <Panel title="Agricultural quiz" subtitle="20 XP for each correct answer">
        {data.quiz.map((q: Row) => (
          <fieldset key={q.id} className="mb-4">
            <legend className="text-sm font-semibold">{q.question}</legend>
            <div className="flex flex-wrap gap-2 mt-1">{q.options.map((o: string, i: number) => <button key={o} type="button" disabled={q.solved} className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(async () => { const r = await api.post(`/learning/quiz/${q.id}`, { answer: i }); setFeedback((f) => ({ ...f, [q.id]: r.data.data.why })); })}>{o}</button>)}</div>
            {(q.why || feedback[q.id]) && <p className="text-xs text-muted mt-1">{q.solved ? '✓ ' : ''}{q.why || feedback[q.id]}</p>}
          </fieldset>
        ))}
      </Panel>
      <Panel title="Leaderboard">
        <label className="flex items-center gap-2 text-sm mb-2"><input type="checkbox" className="accent-forest" checked={data.leaderboardOptIn} onChange={(e) => void run(() => api.put('/learning/leaderboard', { join: e.target.checked }))} />Show my name and XP on the leaderboard</label>
        <Table head={['#', 'Name', 'XP']} rows={board.map((r, i) => [i + 1, r.name, r.xp])} />
      </Panel>
    </div>
  );
}
