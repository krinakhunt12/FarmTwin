import { create } from 'zustand';

export interface Toast { id: number; tone: 'success' | 'danger' | 'info'; text: string }

let next = 1;

export const useToastStore = create<{ toasts: Toast[]; push: (tone: Toast['tone'], text: string) => void; drop: (id: number) => void }>((set, get) => ({
  toasts: [],
  push: (tone, text) => {
    if (get().toasts.some((t) => t.text === text)) return;
    const id = next++;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, tone, text }] }));
    setTimeout(() => get().drop(id), 6000);
  },
  drop: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export const toast = (tone: Toast['tone'], text: string) => useToastStore.getState().push(tone, text);
