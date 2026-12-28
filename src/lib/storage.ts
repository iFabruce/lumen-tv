import { useCallback, useSyncExternalStore } from 'react';
import { bridge, isNative, isTv, loadNativeAccounts, saveNativeAccounts } from './native';

export interface Store<T> {
  get(): T;
  set(v: T | ((prev: T) => T)): void;
  subscribe(l: () => void): () => void;
}

export function createStore<T>(key: string, init: T, persist = true): Store<T> {
  let state = init;
  if (persist) try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const saved = JSON.parse(raw);
      state = init && typeof init === 'object' && !Array.isArray(init) ? { ...init, ...saved } : saved;
    }
  } catch {
    /* corrupted entry: keep defaults */
  }
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(v) {
      state = typeof v === 'function' ? (v as (p: T) => T)(state) : v;
      if (persist) try {
        localStorage.setItem(key, JSON.stringify(state));
      } catch {
        /* quota: in-memory only */
      }
      listeners.forEach((l) => l());
    },
    subscribe(l) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
}

export function useStore<T>(s: Store<T>) {
  return [useSyncExternalStore(s.subscribe, s.get), s.set] as const;
}

export interface Account {
  source?: 'url' | 'file' | 'portal';
  id: string;
  name: string;
  server: string;
  username: string;
  password: string;
}

export interface Settings {
  liveFormat: 'ts' | 'm3u8';
  autoNext: boolean;
  /** Interface sounds. */
  sounds: boolean;
  /** Fewer animations, on top of the system setting. */
  calm: boolean;
  /** Loudest level (%) a voice command may set. */
  voiceMax: number;
  /** Usual language of films and channels ('fr', 'en'…); empty: the first one. */
  audioLang: string;
  /** Language of the subtitles; empty: none. */
  subLang: string;
}

export interface Progress {
  pos: number;
  /** 0: length unknown. */
  dur: number;
  t: number;
}

export interface SeriesResume {
  epId: string;
  season: string;
  label: string;
  t: number;
}

// In the Android app, credentials never touch localStorage: they are kept
// encrypted by the Android Keystore (see SecureStore.kt).
export const accountsStore = createStore<{ list: Account[]; activeId: string | null }>(
  'lumen.accounts',
  { list: [], activeId: null },
  !isNative,
);
/**
 * Accounts live in data/accounts.json on this machine (via the local server),
 * so credentials are entered once whatever the browser or address used.
 * localStorage is only a fallback if the server cannot be reached.
 */
export async function initAccounts() {
  if (isNative) {
    const saved = loadNativeAccounts() as { list?: unknown } | null;
    if (saved && Array.isArray(saved.list)) accountsStore.set(saved as ReturnType<typeof accountsStore.get>);
    accountsStore.subscribe(() => saveNativeAccounts(accountsStore.get()));
    return;
  }
  try {
    const r = await fetch('/api/accounts', { cache: 'no-store' });
    const saved = r.ok ? await r.json() : undefined;
    if (saved && Array.isArray(saved.list)) accountsStore.set(saved);
    else if (saved === null && accountsStore.get().list.length) await pushAccounts();
  } catch {
    /* offline server: keep the local copy */
  }
  accountsStore.subscribe(() => void pushAccounts());
}

function pushAccounts() {
  return fetch('/api/accounts', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(accountsStore.get()),
  }).catch(() => {});
}

export const settingsStore = createStore<Settings>('lumen.settings', {
  liveFormat: 'ts',
  autoNext: true,
  sounds: isTv,
  calm: false,
  voiceMax: 60,
  audioLang: 'fr',
  subLang: '',
});
export const favStore = createStore<Record<string, true>>('lumen.favs', {});
export const progressStore = createStore<Record<string, Progress>>('lumen.progress', {});
export const seriesResumeStore = createStore<Record<string, SeriesResume>>('lumen.seriesResume', {});
const uiStore = createStore<Record<string, string>>('lumen.ui', {});

/**
 * The Android player writes positions by itself while it plays (Progress.kt):
 * they are there even if the TV was switched off in the middle of a film.
 */
export function syncProgress() {
  if (!bridge) return;
  let saved: Record<string, Progress & { mark?: { show: string; epId: string; season: string; label: string } }>;
  try {
    saved = JSON.parse(bridge.progress());
  } catch {
    return;
  }
  const known = progressStore.get();
  const fresh = Object.entries(saved).filter(([k, p]) => p.t > (known[k]?.t ?? 0));
  if (!fresh.length) return;
  progressStore.set((all) => ({ ...all, ...Object.fromEntries(fresh.map(([k, { pos, dur, t }]) => [k, { pos, dur, t }])) }));
  seriesResumeStore.set((all) => {
    const out = { ...all };
    for (const [, { mark, t }] of fresh)
      if (mark && t > (out[mark.show]?.t ?? 0)) out[mark.show] = { epId: mark.epId, season: mark.season, label: mark.label, t };
    return out;
  });
}

const without = <T,>(all: Record<string, T>, key: string) => {
  const { [key]: _, ...rest } = all;
  return rest;
};
/** Takes a film, or the last episode of a series, off the "Reprendre" lists. */
export function forgetProgress(key: string, show?: string) {
  bridge?.forgetProgress(key);
  progressStore.set((all) => without(all, key));
  if (show) seriesResumeStore.set((all) => without(all, show));
}

export function useUi(key: string, init: string) {
  const [ui, set] = useStore(uiStore);
  const setter = useCallback((v: string) => set((u) => ({ ...u, [key]: v })), [key, set]);
  return [ui[key] ?? init, setter] as const;
}

export function useFavs(accId: string, kind: 'live' | 'movie' | 'series') {
  const [favs, set] = useStore(favStore);
  const prefix = `${accId}|${kind}|`;
  const has = useCallback((id: string | number) => !!favs[prefix + id], [favs, prefix]);
  const toggle = useCallback(
    (id: string | number) =>
      set((f) => {
        const n = { ...f };
        if (n[prefix + id]) delete n[prefix + id];
        else n[prefix + id] = true;
        return n;
      }),
    [prefix, set],
  );
  return { has, toggle };
}

export const progressKey = (accId: string, kind: 'movie' | 'ep' | 'rep', id: string | number) => `${accId}|${kind}|${id}`;

export function saveProgress(key: string, pos: number, dur: number) {
  if (!dur || !isFinite(dur)) return;
  progressStore.set((p) => ({ ...p, [key]: { pos, dur, t: Date.now() } }));
}

/** Resume position in seconds, or 0 when finished / barely started. */
export function resumeAt(p?: Progress) {
  return !p || p.pos < 30 || isDone(p) ? 0 : p.pos;
}
export const isDone = (p?: Progress) => !!p?.dur && p.pos / p.dur > 0.95;
/** Share already watched, 0 when there is nothing to resume. */
export const watched = (p?: Progress) => (p?.dur && resumeAt(p) ? p.pos / p.dur : 0);
