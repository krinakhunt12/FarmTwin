/** Thin wrapper over the browser speech APIs. Every voice feature also works by typing. */
import { toast } from '../stores/toastStore';

export type Language = 'en' | 'hi' | 'gu';
export const speechLang: Record<Language, string> = { en: 'en-IN', hi: 'hi-IN', gu: 'gu-IN' };

/* eslint-disable @typescript-eslint/no-explicit-any */
const Recognition = () => (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
export const canListen = () => Boolean(Recognition());

export function listen(lang: string, onText: (text: string) => void, onEnd?: () => void) {
  const Ctor = Recognition();
  if (!Ctor) {
    toast('danger', 'Voice input is not supported in this browser. Please type instead.');
    onEnd?.();
    return;
  }
  const recognition = new Ctor();
  recognition.lang = lang;
  recognition.onresult = (e: any) => onText(e.results[0][0].transcript);
  recognition.onerror = () => toast('danger', 'Could not hear you. Check the microphone permission or type instead.');
  recognition.onend = () => onEnd?.();
  recognition.start();
}

export function speak(text: string, lang: string) {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  window.speechSynthesis.speak(utterance);
}
