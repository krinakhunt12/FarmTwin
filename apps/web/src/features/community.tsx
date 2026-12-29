import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader, Panel } from '../components/UI';
import { api } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { cn } from '../utils/format';
import { RecordForm, Tag, useAction, type Row } from './Records';

const moment = (v: string) => new Date(v).toLocaleString('en-IN');
const useGet = <T,>(url: string, params: object = {}, enabled = true) =>
  useQuery({ queryKey: ['records', url, params], enabled, queryFn: async () => (await api.get(url, { params })).data as { data: T; meta?: Row } });

function PostImage({ id }: { id: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let url = '';
    void api.get(`/community/posts/${id}/image`, { responseType: 'blob' }).then((r) => { url = URL.createObjectURL(r.data); setSrc(url); });
    return () => URL.revokeObjectURL(url);
  }, [id]);
  return src ? <img src={src} alt="Shared by the author" loading="lazy" className="max-h-72 rounded-md my-2" /> : null;
}

function Post({ post, onAuthor }: { post: Row; onAuthor: (id: string) => void }) {
  const run = useAction();
  const [open, setOpen] = useState(false);
  const [reply, setReply] = useState('');
  const { data } = useGet<Row[]>(`/community/posts/${post._id}/comments`, {}, open);
  const report = (targetType: string, targetId: string) => {
    const reason = prompt('Why are you reporting this?');
    if (reason) void run(() => api.post('/community/reports', { targetType, targetId, reason }), 'Reported to moderators.');
  };
  return (
    <Panel title={post.title} actions={<div className="flex gap-1"><Tag>{post.group}</Tag>{post.kind === 'question' && <Tag tone="warn">Question</Tag>}</div>}>
      <p className="text-xs text-muted"><button type="button" className="underline" onClick={() => onAuthor(post.authorId)}>{post.authorName}</button>{post.authorRole === 'expert' && <> <Tag tone="good">Expert</Tag></>} · {moment(post.createdAt)}</p>
      <p className="text-sm whitespace-pre-wrap mt-1">{post.body}</p>
      {post.hasImage && <PostImage id={post._id} />}
      <div className="flex flex-wrap gap-3 text-xs mt-2">
        <button type="button" aria-pressed={post.liked} className={cn('underline', post.liked && 'font-bold')} onClick={() => void run(() => api.post(`/community/posts/${post._id}/like`))}>Like ({post.likeCount})</button>
        <button type="button" aria-expanded={open} className="underline" onClick={() => setOpen(!open)}>Comments ({post.commentCount})</button>
        <button type="button" aria-pressed={post.bookmarked} className="underline" onClick={() => void run(() => api.post(`/community/posts/${post._id}/bookmark`))}>{post.bookmarked ? '★ Bookmarked' : '☆ Bookmark'}</button>
        {post.mine ? <button type="button" className="underline text-danger" onClick={() => confirm('Delete this post?') && void run(() => api.delete(`/community/posts/${post._id}`))}>Delete</button>
          : <button type="button" className="underline text-muted" onClick={() => report('post', post._id)}>Report</button>}
      </div>
      {open && (
        <div className="mt-3 space-y-2">
          {data?.data.map((c) => <div key={c._id} className="text-sm border-l-2 border-line dark:border-darkline pl-3"><span className="text-xs text-muted">{c.authorName}{c.authorRole === 'expert' ? ' · Expert' : ''} · {moment(c.createdAt)}</span> <button type="button" className="text-xs underline text-muted" onClick={() => report('comment', c._id)}>Report</button><div>{c.body}</div></div>)}
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/community/posts/${post._id}/comments`, { body: reply })).then((ok) => ok && setReply('')); }}>
            <input className="ft-input flex-1" aria-label="Write a comment" value={reply} onChange={(e) => setReply(e.target.value)} />
            <button type="submit" className="ft-btn-secondary" disabled={!reply.trim()}>Reply</button>
          </form>
        </div>
      )}
    </Panel>
  );
}

function Messages({ to, onSelect }: { to: string; onSelect: (id: string) => void }) {
  const run = useAction();
  const [draft, setDraft] = useState('');
  const { data: threads } = useGet<Row[]>('/community/messages');
  const { data: chat, refetch } = useGet<Row[]>(`/community/messages/${to}`, {}, Boolean(to));
  const me = useAuthStore((s) => s.user?.id);
  useEffect(() => {
    if (!to) return;
    const timer = setInterval(() => void refetch(), 10_000);
    return () => clearInterval(timer);
  }, [to, refetch]);
  return (
    <Panel title="Private messages">
      <div className="flex flex-wrap gap-2 mb-2">{threads?.data.map((t) => <button key={t.userId} type="button" className={cn(to === t.userId ? 'ft-btn-primary' : 'ft-btn-secondary', '!py-1 !text-xs')} onClick={() => onSelect(t.userId)}>{t.name}{t.unread ? ` (${t.unread})` : ''}</button>)}</div>
      {!to && <p className="text-sm text-muted">Open a farmer's profile to start a conversation.</p>}
      {to && (
        <>
          <div className="max-h-64 overflow-y-auto space-y-1">{chat?.data.map((m) => <div key={m._id} className={cn('text-sm rounded-md p-2 max-w-[80%]', m.fromId === me ? 'ml-auto bg-lime/40 dark:bg-forest' : 'border border-line dark:border-darkline')}>{m.body}<div className="text-[10px] text-muted">{moment(m.createdAt)}</div></div>)}</div>
          <form className="flex gap-2 mt-2" onSubmit={(e) => { e.preventDefault(); void run(() => api.post(`/community/messages/${to}`, { body: draft })).then((ok) => ok && setDraft('')); }}>
            <input className="ft-input flex-1" aria-label="Message" value={draft} onChange={(e) => setDraft(e.target.value)} />
            <button type="submit" className="ft-btn-primary" disabled={!draft.trim()}>Send</button>
          </form>
        </>
      )}
    </Panel>
  );
}

export function CommunityPage() {
  const run = useAction();
  const admin = useAuthStore((s) => s.user?.role) === 'admin';
  const [filter, setFilter] = useState({ group: '', feed: '', search: '', page: 1 });
  const [farmer, setFarmer] = useState('');
  const [chatWith, setChatWith] = useState('');
  const [image, setImage] = useState<File | null>(null);
  const [showProfile, setShowProfile] = useState(false);
  const { data: groups } = useGet<string[]>('/community/groups');
  const { data: posts } = useGet<Row[]>('/community/posts', filter);
  const { data: profile } = useGet<Row>('/community/profile');
  const { data: seen } = useGet<Row>(`/community/farmers/${farmer}`, {}, Boolean(farmer));
  const { data: reports } = useGet<Row[]>('/community/reports', {}, admin);
  const set = (patch: Partial<typeof filter>) => setFilter((f) => ({ ...f, page: 1, ...patch }));
  return (
    <div className="space-y-5">
      <PageHeader title="Farmer Community" description="Share experience and ask questions. Posts are moderated." actions={<button type="button" className="ft-btn-secondary" onClick={() => setShowProfile(!showProfile)}>Profile and privacy</button>} />
      {showProfile && profile && (
        <Panel title="My profile">
          <RecordForm row={{ ...profile.data, crops: profile.data.crops?.join(', ') }} submitLabel="Save"
            fields={[{ key: 'bio', label: 'About me' }, { key: 'region', label: 'Region' }, { key: 'crops', label: 'Crops (comma separated)' }, { key: 'visibility', label: 'Who sees my posts', type: 'select', required: true, options: ['public', 'followers', 'private'] }, { key: 'allowMessages', label: 'Who can message me', type: 'select', required: true, options: ['everyone', 'followers', 'none'] }]}
            onSubmit={(v) => run(() => api.put('/community/profile', { ...v, crops: String(v.crops ?? '').split(',').map((c) => c.trim()).filter(Boolean) }), 'Profile saved.')} />
        </Panel>
      )}
      <Panel title="Write a post">
        <input type="file" aria-label="Attach an image" accept="image/png,image/jpeg,image/webp" className="ft-input block mb-2" onChange={(e) => setImage(e.target.files?.[0] ?? null)} />
        <RecordForm submitLabel="Publish"
          fields={[{ key: 'title', label: 'Title', required: true }, { key: 'kind', label: 'Type', type: 'select', required: true, initial: 'post', options: ['post', 'question'] }, { key: 'group', label: 'Group', type: 'select', required: true, initial: 'General', options: (groups?.data ?? []).map((g) => ({ value: g, label: g })) }, { key: 'body', label: 'Your experience or question', type: 'textarea', required: true }]}
          onSubmit={(v) => run(() => {
            const body = new FormData();
            Object.entries(v).forEach(([k, val]) => body.set(k, String(val)));
            if (image) body.set('image', image);
            return api.post('/community/posts', body, { headers: { 'Content-Type': 'multipart/form-data' } });
          }, 'Published.')} />
      </Panel>
      <div className="flex flex-wrap gap-2">
        <select aria-label="Feed" className="ft-input !w-auto" value={filter.feed} onChange={(e) => set({ feed: e.target.value })}><option value="">All posts</option><option value="following">Following</option><option value="bookmarks">Bookmarks</option></select>
        <select aria-label="Group" className="ft-input !w-auto" value={filter.group} onChange={(e) => set({ group: e.target.value })}><option value="">All groups</option>{groups?.data.map((g) => <option key={g}>{g}</option>)}</select>
        <input aria-label="Search posts" className="ft-input flex-1 min-w-[10rem]" placeholder="Search posts" value={filter.search} onChange={(e) => set({ search: e.target.value })} />
      </div>
      {seen && farmer && (
        <Panel title={seen.data.name} subtitle={`${seen.data.followers} follower(s)${seen.data.role === 'expert' ? ' · Agricultural expert' : ''}`} actions={<button type="button" className="text-xs underline" onClick={() => setFarmer('')}>Close</button>}>
          {seen.data.private ? <p className="text-sm text-muted">This profile is private.</p> : <p className="text-sm">{seen.data.bio || 'No description yet.'} {seen.data.region} {seen.data.crops?.join(', ')}</p>}
          <div className="flex gap-2 mt-2">
            <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.put(`/community/farmers/${farmer}/follow`, { follow: !seen.data.following }))}>{seen.data.following ? 'Unfollow' : 'Follow'}</button>
            <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => setChatWith(farmer)}>Message</button>
          </div>
        </Panel>
      )}
      {posts?.data.map((p) => <Post key={p._id} post={p} onAuthor={setFarmer} />)}
      {posts?.data.length === 0 && <p className="text-sm text-muted">No posts match.</p>}
      {(posts?.meta?.totalPages ?? 1) > 1 && (
        <div className="flex gap-2 items-center justify-center">
          <button type="button" className="ft-btn-secondary" disabled={filter.page <= 1} onClick={() => setFilter({ ...filter, page: filter.page - 1 })}>Newer</button>
          <span className="text-xs">Page {filter.page} of {posts!.meta!.totalPages}</span>
          <button type="button" className="ft-btn-secondary" disabled={filter.page >= posts!.meta!.totalPages} onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>Older</button>
        </div>
      )}
      <Messages to={chatWith} onSelect={setChatWith} />
      {admin && (
        <Panel title={`Moderation queue (${reports?.data.length ?? 0})`}>
          {reports?.data.map((r) => (
            <div key={r._id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span>{r.targetType}: “{r.preview}” by {r.author} — {r.reason}</span>
              <span className="flex gap-2">{['remove', 'keep'].map((d) => <button key={d} type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.post(`/community/reports/${r._id}/${d}`))}>{d === 'remove' ? 'Hide' : 'Keep'}</button>)}</span></div>
          ))}
        </Panel>
      )}
    </div>
  );
}
