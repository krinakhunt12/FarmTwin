/** Provider-neutral streaming chat. Configure with LLM_PROVIDER, LLM_MODEL, LLM_API_KEY and LLM_BASE_URL. */
import { integrations } from '../config/env';

export interface ChatTurn { role: 'user' | 'assistant'; content: string }

export function activeProvider(): string | null {
  const { llmProvider, llmModel, llmApiKey } = integrations;
  if (!llmProvider || !llmModel) return null;
  if ((llmProvider === 'openrouter' || llmProvider === 'gemini') && !llmApiKey) return null;
  return llmProvider;
}

/** Yields the data payload of each server-sent event. */
async function* events(res: Response): AsyncGenerator<string> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop()!;
    for (const line of lines) if (line.startsWith('data:')) yield line.slice(5).trim();
  }
}

export async function* streamChat(system: string, turns: ChatTurn[], signal: AbortSignal): AsyncGenerator<string> {
  const { llmProvider, llmModel, llmApiKey, llmBaseUrl } = integrations;
  const gemini = llmProvider === 'gemini';
  const base = llmBaseUrl || (gemini ? 'https://generativelanguage.googleapis.com/v1beta' : llmProvider === 'openrouter' ? 'https://openrouter.ai/api/v1' : 'http://localhost:11434/v1');
  const res = await fetch(gemini ? `${base}/models/${llmModel}:streamGenerateContent?alt=sse` : `${base}/chat/completions`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json', ...(llmApiKey ? (gemini ? { 'x-goog-api-key': llmApiKey } : { Authorization: `Bearer ${llmApiKey}` }) : {}) },
    body: JSON.stringify(gemini
      ? { systemInstruction: { parts: [{ text: system }] }, contents: turns.map((t) => ({ role: t.role === 'assistant' ? 'model' : 'user', parts: [{ text: t.content }] })) }
      : { model: llmModel, stream: true, messages: [{ role: 'system', content: system }, ...turns] }),
  });
  if (!res.ok || !res.body) throw new Error(`Language model request failed with status ${res.status}`);
  for await (const data of events(res)) {
    if (data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch { continue; }
    const text = gemini ? json.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') : json.choices?.[0]?.delta?.content;
    if (text) yield text as string;
  }
}
