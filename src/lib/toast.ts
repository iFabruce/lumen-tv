import { createStore } from './storage';

export interface Toast {
  id: number;
  text: string;
  icon?: 'bell' | 'check' | 'alert' | 'download';
  action?: { label: string; run: () => void };
}
export const toastStore = createStore<Toast | null>('', null, false);

let timer = 0;
let seq = 0;
export function toast(text: string, icon?: Toast['icon'], action?: Toast['action']) {
  window.clearTimeout(timer);
  const id = ++seq;
  toastStore.set({ id, text, icon, action });
  timer = window.setTimeout(() => toastStore.get()?.id === id && toastStore.set(null), action ? 12e3 : 3500);
}
