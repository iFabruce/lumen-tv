// Playing a channel, shared by the home page, the guide and the channel list.
import { Portal } from './portal';
import { isNative, playNative, windowAround } from './native';
import { createStore, settingsStore } from './storage';
import type { LiveStream, Xtream } from './xtream';

/** Last channels watched, most recent first, per account. */
export const recentStore = createStore<Record<string, number[]>>('lumen.recent', {});
export const addRecent = (acc: string, id: number) =>
  recentStore.set((r) => ({ ...r, [acc]: [id, ...(r[acc] ?? []).filter((x) => x !== id)].slice(0, 12) }));

/** Preferred format first, the other one as a fallback. */
export function liveUrls(api: Xtream, id: number) {
  const ts = api.liveUrl(id, 'ts');
  if (api.acc.source) return [ts];
  const hls = api.liveUrl(id, 'm3u8');
  return settingsStore.get().liveFormat === 'ts' ? [ts, hls] : [hls, ts];
}

/** Android: full-screen player, zapping through `from`. */
export function playLiveNative(
  api: Xtream,
  s: LiveStream,
  from: LiveStream[],
  category: (id: string) => string | undefined,
  onEnd?: (last: LiveStream) => void,
) {
  if (!isNative) return;
  const list = from.includes(s) ? from : [s, ...from];
  const w = windowAround(list, list.indexOf(s));
  addRecent(api.acc.id, s.id);
  playNative(
    {
      live: true,
      index: w.index,
      items: w.items.map((c) => {
        const [url, fallback] = liveUrls(api, c.id);
        return { id: c.id, url, fallback, hls: c.hls, resolveOnZap: api instanceof Portal, title: c.name, subtitle: [c.num || '', category(c.cat)].filter(Boolean).join('  ·  ') };
      }),
    },
    (r) => {
      const last = w.items[r.index];
      if (!last) return;
      addRecent(api.acc.id, last.id);
      onEnd?.(last);
    },
    api instanceof Portal ? (id) => api.prepare(id) : undefined,
  );
}
