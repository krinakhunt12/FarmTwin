/** Streaming copilot chat, shared by the full page and the side panel. */
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Mic, Send, Trash2 } from 'lucide-react';
import { api, refreshSession } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { toast } from '../stores/toastStore';
import { cn } from '../utils/format';
import { useAction, useRecords, type Row } from './Records';
import { listen, speechLang, type Language } from './speech';

export const SUGGESTIONS = [
  'Why is my cotton crop showing stress?', 'Which crop requires less water?', 'How much profit can I expect this season?',
  'Compare my plots.', 'What happens if rainfall decreases next month?', 'Which farming expenses are increasing?', 'Generate an irrigation plan for my farm.', 'Summarise my farm report.',
];

/** Reads server-sent events from the chat endpoint. */
export async function streamCopilot(body: object, on: (event: string, data: Row) => void) {
  const send = () => fetch(`${api.defaults.baseURL}/copilot/chat`, {
    method: 'POST', credentials: 'include',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${useAuthStore.getState().accessToken}` },
    body: JSON.stringify(body),
  });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error?.message ?? 'The assistant is unavailable.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop()!;
    for (const block of blocks) {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (event && data) on(event, JSON.parse(data));
    }
  }
}

export function Chat({ farmId, compact = false }: { farmId: string; compact?: boolean }) {
  const qc = useQueryClient();
  const run = useAction();
  const userLanguage = useAuthStore((s) => s.user?.language) as Language | undefined;
  const [language, setLanguage] = useState<Language>(userLanguage ?? 'en');
  const [conversationId, setConversationId] = useState('');
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState<{ question: string; answer: string } | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const { data: conversations = [] } = useRecords<Row[]>('/copilot/conversations', farmId);
  const { data: messages = [] } = useRecords<Row[]>(`/copilot/conversations/${conversationId}/messages`, conversationId ? farmId : null);
  const shown = conversationId ? messages : [];
  useEffect(() => { setConversationId(''); }, [farmId]);
  useEffect(() => { bottom.current?.scrollIntoView?.({ block: 'nearest' }); }, [shown.length, pending?.answer]);

  const ask = async (question: string) => {
    if (!question.trim() || pending) return;
    setDraft('');
    setPending({ question, answer: '' });
    let id = conversationId;
    try {
      await streamCopilot({ farmId, content: question, language, ...(id ? { conversationId: id } : {}) }, (event, data) => {
        if (event === 'conversation') id = data.id;
        if (event === 'delta') setPending((p) => p && { ...p, answer: p.answer + data.text });
      });
      setConversationId(id);
      await qc.invalidateQueries({ queryKey: ['records'] });
    } catch (err) {
      toast('danger', (err as Error).message);
      setDraft(question);
    }
    setPending(null);
  };

  const bubble = (role: string, content: string, key: string, extra?: Row) => (
    <div key={key} className={cn('rounded-md p-3 text-sm whitespace-pre-wrap', role === 'user' ? 'bg-lime/40 dark:bg-forest ml-8' : 'border border-line dark:border-darkline mr-4')}>
      {content || '…'}
      {extra?.sources?.length > 0 && <p className="text-[11px] text-muted mt-2">{extra!.provider === 'built-in' ? 'Built-in answer' : `Model: ${extra!.provider}`} · Based on: {extra!.sources.join(', ')}</p>}
      {extra?.actions?.length > 0 && (
        <div className="flex flex-wrap gap-2 mt-2">
          {extra!.actions.map((a: Row, i: number) => (
            <button key={i} type="button" className="ft-btn-secondary !py-1 !text-xs"
              onClick={() => confirm(`${a.label}? This changes your virtual farm.`) && void run(async () => { const r = await api.post('/copilot/actions', { farmId, action: a.action, confirmed: true }); toast('success', r.data.data.result); })}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-3 h-full">
      <div className="flex gap-2">
        <select aria-label="Conversation" className="ft-input !py-1 flex-1 min-w-0" value={conversationId} onChange={(e) => setConversationId(e.target.value)}>
          <option value="">New conversation</option>
          {conversations.map((c) => <option key={c._id} value={c._id}>{c.title}</option>)}
        </select>
        <select aria-label="Reply language" className="ft-input !py-1 !w-auto" value={language} onChange={(e) => setLanguage(e.target.value as Language)}><option value="en">English</option><option value="hi">हिन्दी</option><option value="gu">ગુજરાતી</option></select>
        {conversationId && <button type="button" aria-label="Delete conversation" className="p-1 text-danger" onClick={() => confirm('Delete this conversation?') && void run(() => api.delete(`/copilot/conversations/${conversationId}`)).then(() => setConversationId(''))}><Trash2 className="w-4 h-4" /></button>}
      </div>
      <div className={cn('overflow-y-auto space-y-2', compact ? 'flex-1 min-h-0' : 'h-[26rem]')} aria-live="polite">
        {shown.map((m) => bubble(m.role, m.content, m._id, m))}
        {pending && bubble('user', pending.question, 'q')}
        {pending && bubble('assistant', pending.answer, 'a')}
        {!pending && shown.length === 0 && <div className="flex flex-wrap gap-2">{SUGGESTIONS.map((s) => <button key={s} type="button" className="ft-btn-secondary !py-1 !text-xs text-left" onClick={() => void ask(s)}>{s}</button>)}</div>}
        <div ref={bottom} />
      </div>
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(draft); }}>
        <input className="ft-input flex-1 min-w-0" aria-label="Ask FarmTwin AI" placeholder="Ask about your farm" maxLength={1500} value={draft} onChange={(e) => setDraft(e.target.value)} />
        <button type="button" aria-label="Speak your question" className="ft-btn-secondary !p-2" onClick={() => listen(speechLang[language], setDraft)}><Mic className="w-4 h-4" /></button>
        <button type="submit" aria-label="Send" className="ft-btn-primary !p-2" disabled={Boolean(pending)}><Send className="w-4 h-4" /></button>
      </form>
      <p className="text-[11px] text-muted">Answers use simulated readings and estimates. Check real conditions before acting.</p>
    </div>
  );
}
