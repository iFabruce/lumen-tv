// Phrases sent by the phone remote ("mets TF1", "volume à 30", "rappelle-moi Koh-Lanta"…).
// speech.ts understands them; here they are looked up in the catalogue and
// carried out, or handed to the view concerned (useRequest).
import { translate } from './i18n';
import { useEffect } from 'react';
import { clock, pretty } from './hooks';
import { recentStore } from './live';
import { bridge, isTv, stopPlayer } from './native';
import { addReminder, removeReminder, remindersStore, whenLabel } from './reminders';
import { parse, queryTokens, score, type Intent, type Tab } from './speech';
import { createStore, favStore, settingsStore, useStore } from './storage';
import type { EpgItem, LiveStream, Xtream } from './xtream';

export type { Tab };
const TAB_LABEL: Record<Tab, string> = { home: translate('Accueil', 'Home'), live: translate('Direct', 'Live TV'), guide: translate('Guide TV', 'TV guide'), sport: translate('Matchs à revoir', 'Match replays'), movies: translate('Films', 'Movies'), series: translate('Séries', 'Series') };

function best<T extends { name: string }>(items: T[], query: string[], bonus: (x: T) => number = () => 0) {
  let top: T | undefined;
  let topScore = 0;
  let topTotal = 0;
  let ties = 0; // how many share the best score: several versions of a film
  for (const x of items) {
    const s = score(x.name, query);
    if (!s) continue;
    const total = s + bonus(x);
    if (s > topScore) ties = 1;
    else if (s === topScore) ties++;
    if (s > topScore || (s === topScore && total > topTotal)) {
      top = x;
      topScore = s;
      topTotal = total;
    }
  }
  return { item: top, score: topScore, ties };
}


// ---- requests carried out by the views ------------------------------------------

export interface Request {
  tab: Tab;
  /** Item to open: channel, film or series. */
  id?: number;
  /** Start playing it too. */
  play?: boolean;
  /** Or a search to show. */
  query?: string;
  /** Guide: moment to show, or the list of reminders. */
  at?: number;
  list?: boolean;
}
const requestStore = createStore<Request | null>('', null, false);

/** Runs `run` for the requests addressed to this tab, once its list is loaded. */
export function useRequest(tab: Tab, ready: boolean, run: (r: Request) => void) {
  const [req] = useStore(requestStore);
  useEffect(() => {
    if (!req || req.tab !== tab || !ready) return;
    requestStore.set(null);
    run(req);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [req, ready]);
}

/** Puts the TV focus on the first result once the list is drawn. */
export function focusSoon(selector: string) {
  if (isTv) window.setTimeout(() => document.querySelector<HTMLElement>(selector)?.focus(), 500);
}

export interface VoiceHost {
  api: Xtream;
  /** Shows a tab, with dialogs closed. */
  open(tab: Tab): void;
}
let host: VoiceHost | null = null;
export const setVoiceHost = (h: VoiceHost | null) => {
  host = h;
};

export async function request(r: Request) {
  await stopPlayer();
  host?.open(r.tab);
  requestStore.set(r);
}
export const watchChannel = (id: number) => request({ tab: 'live', id, play: true });

interface Reply {
  ok: boolean;
  message: string;
}
const reply = (ok: boolean, message: string): Reply => ({ ok, message });

/** 8:30 pm today, or now if it is later. */
const evening = () => Math.max(Date.now(), new Date().setHours(20, 30, 0, 0));

// ---- volume -----------------------------------------------------------------------

/** A misheard number must never blast the living room: voice stops at the chosen limit. */
function volume(it: Extract<Intent, { type: 'volume' }>): Reply {
  const { level, fixed } = JSON.parse(bridge!.volume()) as { level: number; fixed: boolean };
  const max = settingsStore.get().voiceMax;
  if (fixed) {
    if (it.by == null) return reply(false, translate('Cette TV ne permet que « plus fort » ou « moins fort »', 'This TV only supports “volume up” and “volume down”'));
    bridge!.remoteKey(it.by > 0 ? 'volup' : 'voldown', 0);
    return reply(true, it.by > 0 ? 'Volume +' : 'Volume −');
  }
  const wanted = it.set ?? level + it.by!;
  if (wanted > level && level >= max) return reply(true, translate(`Volume déjà à ${level} %, la limite à la voix est ${max} %`, "Volume is already at {0}%. Voice control is limited to {1}%.", level, max));
  const now = bridge!.setVolume(Math.max(0, wanted), Math.max(max, wanted < level ? level : 0));
  return reply(true, wanted > max && wanted > level ? translate(`Volume ${now} %, limité pour vos oreilles`, "Volume capped at {0}% to protect your hearing", now) : translate(`Volume ${now} %`, "Volume {0}%", now));
}

// ---- guide and reminders ------------------------------------------------------------

const channelBonus = (api: Xtream) => {
  const favs = favStore.get();
  return (c: LiveStream) =>
    (favs[`${api.acc.id}|live|${c.id}`] ? 8 : 0) + (/^\W*FR\b/.test(c.name) ? 4 : 0) + (/\bF?HD\b/.test(c.name) ? 1 : 0);
};
const findChannel = async (api: Xtream, name: string) => best(await api.liveStreams(), queryTokens(name), channelBonus(api));

async function guide(api: Xtream, it: Extract<Intent, { type: 'guide' }>): Promise<Reply> {
  const at = it.tonight ? evening() : Date.now();
  if (!it.channel) {
    await request({ tab: 'guide', at });
    return reply(true, it.tonight ? translate('Guide TV de ce soir', 'Tonight’s TV guide') : translate('Guide TV', 'TV guide'));
  }
  const c = (await findChannel(api, it.channel)).item;
  if (!c) return reply(false, translate(`Pas de chaîne « ${it.channel} »`, "No channel named “{0}”", it.channel));
  await request({ tab: 'guide', at, id: c.id });
  const list = await api.epg(c.id).catch(() => []);
  const i = list.findIndex((e) => e.end > at);
  if (i < 0) return reply(true, translate(`${pretty(c.name)} : programme non communiqué`, "{0}: no listings available", pretty(c.name)));
  const next = list[i + 1];
  return reply(true, `${pretty(c.name)} : ${list[i].title}${next ? translate(`, puis ${next.title} à ${clock(next.start)}`, ", then {0} at {1}", next.title, clock(next.start)) : ''}`);
}

/** Channels worth searching for a title: favourites, recent ones, then the first of the list. */
async function likelyChannels(api: Xtream) {
  const all = await api.liveStreams();
  const favs = favStore.get();
  const recent = new Set(recentStore.get()[api.acc.id] ?? []);
  const mine = all.filter((c) => recent.has(c.id) || favs[`${api.acc.id}|live|${c.id}`]);
  return [...new Set([...mine, ...all])].slice(0, 40);
}

async function remind(api: Xtream, it: Extract<Intent, { type: 'remind' }>): Promise<Reply> {
  const day = new Date().setHours(0, 0, 0, 0) + (it.tomorrow ? 864e5 : 0);
  let at = it.at != null ? day + it.at * 60e3 : it.tonight ? evening() : undefined;
  if (at != null && at < Date.now() && !it.tonight) at += 864e5;

  let c: LiveStream | undefined;
  let what = it.what;
  if (it.channel) {
    c = (await findChannel(api, it.channel)).item;
    if (!c) return reply(false, translate(`Pas de chaîne « ${it.channel} »`, "No channel named “{0}”", it.channel));
  } else if (at != null) {
    // "rappelle-moi TF1 à 21 h": the name is a channel, not a title.
    const m = await findChannel(api, what);
    if (m.item && m.score >= 85) {
      c = m.item;
      what = '';
    }
  }
  const now = Date.now();
  const q = queryTokens(what);
  const fits = (e: EpgItem) =>
    e.start > now && (what ? score(e.title, q) > 0 && (!it.tomorrow || e.start >= day) : at != null && e.end > at + 60e3 && e.start < at + 90 * 60e3);
  if (!what && at == null) return reply(false, translate('Dites l’émission ou l’heure : « rappelle-moi TF1 à 21 h »', 'Say the show or time, for example “remind me about TF1 at 9 PM”'));

  let found: { c: LiveStream; e: EpgItem } | undefined;
  let onAir: LiveStream | undefined;
  await Promise.all(
    (c ? [c] : await likelyChannels(api)).map(async (x) => {
      const list = await api.epg(x.id).catch(() => []);
      const e = list.find(fits);
      if (e && (!found || e.start < found.e.start)) found = { c: x, e };
      if (what && list.some((p) => p.start <= now && p.end > now && score(p.title, q) > 0)) onAir ??= x;
    }),
  );
  if (!found) {
    if (onAir) return reply(true, translate(`C’est en ce moment sur ${pretty(onAir.name)}`, "Playing now on {0}", pretty(onAir.name)));
    return reply(false, c ? translate(`Rien trouvé sur ${pretty(c.name)}`, "Nothing found on {0}", pretty(c.name)) : translate(`« ${what} » introuvable : dites aussi la chaîne`, "Couldn’t find “{0}”. Try including the channel name.", what));
  }
  const { c: ch, e } = found;
  addReminder({ acc: api.acc.id, ch: ch.id, channel: pretty(ch.name), title: e.title, start: e.start, end: e.end });
  return reply(true, translate(`Rappel ajouté : ${e.title}, ${pretty(ch.name)}, ${whenLabel(e.start)}`, "Reminder added: {0}, {1}, {2}", e.title, pretty(ch.name), whenLabel(e.start)));
}

function forget(what: string): Reply {
  const list = remindersStore.get();
  if (!list.length) return reply(false, translate('Aucun rappel', 'No reminders'));
  const q = queryTokens(what);
  const out = what ? list.filter((r) => score(r.title, q) || score(r.channel, q)) : list;
  if (!out.length) return reply(false, translate(`Pas de rappel pour « ${what} »`, "No reminder for “{0}”", what));
  out.forEach((r) => removeReminder(r.id));
  return reply(true, out.length > 1 ? translate(`${out.length} rappels retirés`, "{0} reminders removed", out.length) : translate(`Rappel retiré : ${out[0].title}`, "Reminder removed: {0}", out[0].title));
}

async function run(text: string): Promise<Reply> {
  const it = parse(text);
  if (!it) return reply(false, translate('Je n’ai pas compris', 'I didn’t catch that'));
  if (it.type === 'key') {
    if (bridge!.isPlaying() || !['play', 'pause', 'stop', 'next', 'prev', 'seek', 'restart'].includes(it.key)) {
      bridge!.remoteKey(it.key, it.value ?? 0);
      return reply(true, it.say);
    }
    // "Lecture" on the page of a film or a series starts it.
    const start = it.key === 'play' && document.querySelector<HTMLElement>('.modal.detail .btn.primary');
    if (!start) return reply(false, translate('Rien n’est en cours de lecture', 'Nothing is playing'));
    start.click();
    return reply(true, it.say);
  }
  if (it.type === 'volume') return volume(it);
  if (it.type === 'leveling') {
    bridge!.setLeveler(it.mode);
    return reply(true, { OFF: translate('Son d’origine', 'Original audio'), NORMAL: translate('Volume équilibré', 'Balanced volume'), NIGHT: translate('Volume équilibré, mode nuit', 'Balanced volume, night mode') }[it.mode]);
  }
  if (it.type === 'forget') return forget(it.what);
  if (!host) return reply(false, translate('Connectez d’abord un compte sur la TV', 'Sign in on your TV first'));
  const { api } = host;
  if (it.type === 'tab') {
    await stopPlayer();
    host.open(it.tab);
    return reply(true, TAB_LABEL[it.tab]);
  }
  if (it.type === 'guide') return guide(api, it);
  if (it.type === 'remind') return remind(api, it);
  if (it.type === 'reminders') {
    await request({ tab: 'guide', list: true });
    const n = remindersStore.get().length;
    return reply(true, n ? `${n} rappel${n > 1 ? 's' : ''}` : translate('Aucun rappel', 'No reminders'));
  }
  if (it.type === 'replay') {
    await request({ tab: 'sport', query: it.query });
    return reply(true, translate(`Matchs à revoir : ${it.query}`, "Match replays: {0}", it.query));
  }
  if (it.type === 'number') {
    const ch = (await api.liveStreams()).find((c) => c.num === it.num);
    if (!ch) return reply(false, translate(`Pas de chaîne ${it.num}`, "No channel {0}", it.num));
    await watchChannel(ch.id);
    return reply(true, ch.name);
  }

  const q = queryTokens(it.query);
  const wants = (t: Tab) => it.kind === t || it.kind === 'any';
  const live = wants('live') ? best(await api.liveStreams(), q, channelBonus(api)) : null;
  if (live?.item && !it.search && live.score >= (it.kind === 'live' ? 1 : 50)) {
    // A film with exactly this title wins over a channel that merely starts with it.
    const film = it.kind === 'any' && live.score < 100 ? best(await api.movies().catch(() => []), q) : null;
    if (!film || film.score < 100) {
      await watchChannel(live.item.id);
      return reply(true, live.item.name);
    }
  }

  const film = wants('movies') ? best(await api.movies(), q) : null;
  const show = wants('series') ? best(await api.shows(), q) : null;
  if (!it.search) {
    if (film?.item && film.score === 100 && film.ties === 1 && show?.score !== 100) {
      await request({ tab: 'movies', id: film.item.id, play: true });
      return reply(true, film.item.name);
    }
    if (show?.item && show.score === 100 && show.ties === 1 && film?.score !== 100) {
      await request({ tab: 'series', id: show.item.id });
      return reply(true, translate(`${show.item.name} : dites « lecture » pour lancer`, "{0}: say “play” to start", show.item.name));
    }
  }
  // Not certain: show the results and let the viewer choose.
  const options: [Tab, number][] = [
    ['movies', film?.score ?? 0],
    ['series', show?.score ?? 0],
    ['live', live?.score ?? 0],
  ];
  const [tab, top] = options.reduce((a, b) => (b[1] > a[1] ? b : a));
  if (!top) return reply(false, translate(`Rien trouvé pour « ${it.query} »`, "No results for “{0}”", it.query));
  await request({ tab, query: it.query });
  return reply(true, translate(`Résultats sur la TV pour « ${it.query} »`, "Results on TV for “{0}”", it.query));
}

/** What the Android side may call on the page. */
export function initVoice() {
  const w = window as unknown as Record<string, unknown>;
  // Reminder accepted, or "watch" pressed on the phone.
  w.lumenWatch = (id: number) => void watchChannel(id);
  w.lumenOpen = (tab: Tab) => void request({ tab, at: Date.now() });
  w.lumenForget = (id: string) => removeReminder(id);
  // Programme shown over the picture when changing channel.
  w.lumenNowNext = async (id: number) => {
    const list = await host?.api.epg(id).catch(() => []);
    const now = Date.now();
    const cur = list?.find((e) => e.start <= now && e.end > now);
    const next = list?.find((e) => e.start > now);
    bridge!.nowNext(id, JSON.stringify({ title: cur?.title, start: cur?.start, end: cur?.end, next: next?.title, nextStart: next?.start }));
  };
  if (!isTv) return;
  w.lumenVoice = async (id: string, text: string) => {
    const answer = await run(text).catch((e) => reply(false, (e as Error)?.message || translate('Erreur sur la TV', 'TV error')));
    bridge!.remoteReply(id, JSON.stringify(answer));
  };
}
