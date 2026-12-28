import { locale, translate } from './i18n';
import { cached, clearCache } from './cache';
import type { Account } from './storage';

export const proxied = (url: string) => `/proxy?url=${encodeURIComponent(url)}`;

export interface Category {
  id: string;
  name: string;
}
export interface LiveStream {
  /** HLS manifest detected by content, including extensionless links. */
  hls?: boolean;
  id: number;
  num: number;
  name: string;
  icon: string;
  cat: string;
  archive: number;
  /** Days kept by the server for replay. */
  days?: number;
}
export interface Movie {
  id: number;
  name: string;
  icon: string;
  cat: string;
  rating: number;
  ext: string;
  added: number;
  /** From the panel, or read in the title. */
  year?: number;
  released?: string;
  tmdb?: number;
}
export interface Show {
  id: number;
  name: string;
  icon: string;
  cat: string;
  rating: number;
  year: string;
  genre: string;
  updated: number;
}
export interface MovieInfo {
  plot: string;
  cast: string;
  director: string;
  genre: string;
  release: string;
  duration: string;
  rating: number;
  backdrop: string;
  poster: string;
  ext: string;
}
export interface Episode {
  id: string;
  num: number;
  season: string;
  title: string;
  ext: string;
  plot: string;
  duration: string;
  image: string;
}
export interface ShowInfo {
  name: string;
  cover: string;
  backdrop: string;
  plot: string;
  cast: string;
  genre: string;
  release: string;
  rating: number;
  seasons: { num: string; episodes: Episode[] }[];
}
export interface EpgItem {
  title: string;
  desc: string;
  start: number;
  end: number;
}
/** Programme already broadcast, still on the server. */
export interface PastItem extends EpgItem {
  /** Start in the server's own time: "2026-12-21:20-45". */
  at: string;
}
export interface AuthInfo {
  user_info?: {
    auth?: number | string;
    status?: string;
    exp_date?: string | number | null;
    max_connections?: string | number;
    active_cons?: string | number;
    is_trial?: string | number;
    message?: string;
  };
  server_info?: { url?: string; timezone?: string };
}

const H6 = 6 * 3600e3;
const DAY = 24 * 3600e3;

/** Xtream panels sometimes return objects instead of arrays, or false. */
const arr = (x: unknown): any[] => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const str = (x: unknown) => (x == null ? '' : String(x).trim());
const num = (x: unknown) => {
  const n = Number(x);
  return isFinite(n) ? n : 0;
};
const rating = (s: any) => num(s.rating) || num(s.rating_5based) * 2;
/** "Film (2026)", "Film - 2026", "Film 2026" */
const yearIn = (name: string) => num(/[\s([]((?:19|20)\d\d)[)\]]?(?=\s*$|\s*[([|]|\s+(?:4k|uhd|fhd|hd|multi|vf|vost))/i.exec(name)?.[1]);
const firstOf = (x: unknown) => (Array.isArray(x) ? str(x[0]) : str(x));

function b64(s: string) {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
  } catch {
    return s;
  }
}

/** 1766349900000 -> "2026-12-21:20-45" in the server's time zone. */
function serverTime(ms: number, zone?: string) {
  if (!zone) return undefined;
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(ms)
        .map((x) => [x.type, x.value]),
    );
    return `${p.year}-${p.month}-${p.day}:${p.hour}-${p.minute}`;
  } catch {
    return undefined; // zone unknown to this device
  }
}

export function normalizeServer(input: string) {
  let v = input.trim();
  if (!/^https?:\/\//i.test(v)) v = 'http://' + v;
  const u = new URL(v);
  const path = u.pathname.replace(/\/(player_api|get|panel_api|xmltv)\.php$/i, '').replace(/\/+$/, '');
  return `${u.protocol}//${u.host}${path}`;
}

/** Accepts an M3U link like http://host:port/get.php?username=..&password=.. */
export function parseM3uLink(input: string) {
  try {
    const u = new URL(input.trim());
    const username = u.searchParams.get('username');
    const password = u.searchParams.get('password');
    if (!username || !password) return null;
    return { server: normalizeServer(u.origin + u.pathname), username, password };
  } catch {
    return null;
  }
}

// Guide: a few requests at a time, latest asked first (the rows now on screen).
const EPG_TTL = 20 * 60e3;
const EPG_PARALLEL = 4;
let epgRunning = 0;
const epgQueue: (() => void)[] = [];
async function epgSlot<T>(job: () => Promise<T>): Promise<T> {
  if (epgRunning >= EPG_PARALLEL) await new Promise<void>((go) => epgQueue.push(go));
  epgRunning++;
  try {
    return await job();
  } finally {
    epgRunning--;
    epgQueue.pop()?.();
  }
}

export class Xtream {
  private epgs = new Map<number, { t: number; p: Promise<EpgItem[]>; v?: EpgItem[] }>();
  readonly base: string;
  constructor(readonly acc: Account) {
    this.base = acc.server.replace(/\/+$/, '');
  }

  private key(name: string) {
    return `${this.acc.id}:${name}`;
  }

  private get cred() {
    return `${encodeURIComponent(this.acc.username)}/${encodeURIComponent(this.acc.password)}`;
  }

  async call<T = any>(action?: string, params: Record<string, string | number> = {}): Promise<T> {
    const u = new URL(`${this.base}/player_api.php`);
    u.searchParams.set('username', this.acc.username);
    u.searchParams.set('password', this.acc.password);
    if (action) u.searchParams.set('action', action);
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, String(v));
    let r: Response;
    try {
      r = await fetch(proxied(u.href));
    } catch {
      throw new Error(translate('Proxy local injoignable', 'Can’t reach the local proxy'));
    }
    if (r.status === 502) throw new Error(translate('Serveur IPTV injoignable', 'Can’t reach the IPTV server'));
    if (!r.ok) throw new Error(translate(`Le serveur a répondu ${r.status}`, "Server returned {0}", r.status));
    const text = await r.text();
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new Error(translate('Réponse inattendue du serveur', 'Unexpected server response'));
    }
  }

  auth() {
    return this.call<AuthInfo>();
  }

  /** Why the provider refuses this account, or null when all is well (or unknown). */
  async refusal(): Promise<{ title: string; text: string } | null> {
    const u = (await this.auth())?.user_info;
    if (!u) return null;
    const end = num(u.exp_date) * 1000;
    if (u.status === 'Expired' || (end && end < Date.now()))
      return { title: translate('Abonnement expiré', 'Subscription expired'), text: (end ? translate(`Terminé le ${new Date(end).toLocaleDateString(locale, { dateStyle: 'long' })}. `, "Expired on {0}. ", new Date(end).toLocaleDateString(locale, { dateStyle: 'long' })) : '') + translate('Renouvelez-le auprès de votre fournisseur.', 'Renew your subscription with your provider.') };
    if (num(u.auth) === 0 && u.auth != null) return { title: translate('Identifiants refusés', 'Invalid credentials'), text: translate('Votre fournisseur ne reconnaît plus ce compte.', 'Your provider no longer recognizes this account.') };
    if (u.status && u.status !== 'Active') return { title: translate('Compte suspendu', 'Account suspended'), text: translate('Contactez votre fournisseur.', 'Contact your provider.') };
    return null;
  }

  private categories(action: string, name: string) {
    return cached(this.key(name), H6, async () =>
      arr(await this.call(action)).map((c): Category => ({ id: str(c.category_id), name: str(c.category_name) })),
    );
  }

  liveCategories() {
    return this.categories('get_live_categories', 'live_cats');
  }
  vodCategories() {
    return this.categories('get_vod_categories', 'vod_cats');
  }
  seriesCategories() {
    return this.categories('get_series_categories', 'series_cats');
  }

  liveStreams() {
    return cached(this.key('live'), H6, async () =>
      arr(await this.call('get_live_streams')).map(
        (s): LiveStream => ({
          id: num(s.stream_id),
          num: num(s.num),
          name: str(s.name),
          icon: str(s.stream_icon),
          cat: str(s.category_id),
          archive: num(s.tv_archive),
          days: num(s.tv_archive_duration),
        }),
      ),
    );
  }

  movies() {
    return cached(this.key('vod'), H6, async () =>
      arr(await this.call('get_vod_streams')).map(
        (s): Movie => ({
          id: num(s.stream_id),
          name: str(s.name),
          icon: str(s.stream_icon),
          cat: str(s.category_id),
          rating: rating(s),
          ext: str(s.container_extension) || 'mp4',
          added: num(s.added),
          year: num(s.year) || num(str(s.releasedate || s.release_date || s.releaseDate).slice(0, 4)) || yearIn(str(s.name)),
          released: str(s.releasedate || s.release_date || s.releaseDate),
          tmdb: num(s.tmdb || s.tmdb_id),
        }),
      ),
    );
  }

  shows() {
    return cached(this.key('series'), H6, async () =>
      arr(await this.call('get_series')).map(
        (s): Show => ({
          id: num(s.series_id),
          name: str(s.name),
          icon: str(s.cover),
          cat: str(s.category_id),
          rating: rating(s),
          year: str(s.releaseDate || s.release_date).slice(0, 4),
          genre: str(s.genre),
          updated: num(s.last_modified),
        }),
      ),
    );
  }

  movieInfo(id: number) {
    return cached(this.key(`vod_info:${id}`), DAY, async (): Promise<MovieInfo> => {
      const r = await this.call('get_vod_info', { vod_id: id });
      const i = r?.info && typeof r.info === 'object' ? r.info : {};
      return {
        plot: str(i.plot || i.description),
        cast: str(i.cast || i.actors),
        director: str(i.director),
        genre: str(i.genre),
        release: str(i.releasedate || i.release_date),
        duration: str(i.duration),
        rating: rating(i),
        backdrop: firstOf(i.backdrop_path),
        poster: str(i.movie_image || i.cover_big),
        ext: str(r?.movie_data?.container_extension),
      };
    });
  }

  showInfo(id: number) {
    return cached(this.key(`series_info:${id}`), H6, async (): Promise<ShowInfo> => {
      const r = await this.call('get_series_info', { series_id: id });
      const i = r?.info && typeof r.info === 'object' ? r.info : {};
      const eps = r?.episodes && typeof r.episodes === 'object' ? r.episodes : {};
      const seasons = Object.entries(eps)
        .map(([season, list]) => ({
          num: str(season),
          episodes: arr(list)
            .map(
              (e): Episode => ({
                id: str(e.id),
                num: num(e.episode_num),
                season: str(e.season ?? season),
                title: str(e.title),
                ext: str(e.container_extension) || 'mp4',
                plot: str(e.info?.plot),
                duration: str(e.info?.duration),
                image: str(e.info?.movie_image || e.info?.cover_big),
              }),
            )
            .sort((a, b) => a.num - b.num),
        }))
        .filter((s) => s.episodes.length)
        .sort((a, b) => num(a.num) - num(b.num));
      return {
        name: str(i.name),
        cover: str(i.cover),
        backdrop: firstOf(i.backdrop_path),
        plot: str(i.plot),
        cast: str(i.cast),
        genre: str(i.genre),
        release: str(i.releaseDate || i.release_date),
        rating: rating(i),
        seasons,
      };
    });
  }

  async shortEpg(streamId: number, limit = 8): Promise<EpgItem[]> {
    const r = await this.call('get_short_epg', { stream_id: streamId, limit });
    const now = Date.now();
    const list = arr(r?.epg_listings)
      .map((e) => ({
        title: b64(str(e.title)),
        desc: b64(str(e.description)),
        start: num(e.start_timestamp) * 1000,
        end: num(e.stop_timestamp) * 1000,
      }))
      .filter((e) => e.end > now && e.end > e.start)
      .sort((a, b) => a.start - b.start);
    // Some panels send the same programme twice.
    return list.filter((e, i) => !i || e.start >= list[i - 1].end - 60e3);
  }

  /** Programmes on air and to come, kept 20 minutes in memory. */
  epg(id: number): Promise<EpgItem[]> {
    const hit = this.epgs.get(id);
    if (hit && Date.now() - hit.t < EPG_TTL) return hit.p;
    const entry: { t: number; p: Promise<EpgItem[]>; v?: EpgItem[] } = {
      t: Date.now(),
      // A busy server refuses now and then: asked again before giving up.
      p: (async () => {
        for (let n = 1; ; n++) {
          try {
            return await epgSlot(() => this.shortEpg(id, 40));
          } catch (e) {
            if (n === 3) throw e;
            await new Promise((r) => setTimeout(r, n * 2500));
          }
        }
      })(),
    };
    this.epgs.set(id, entry);
    entry.p.then(
      (v) => (entry.v = v),
      () => this.epgs.delete(id),
    );
    return entry.p;
  }
  /** What epg() already knows, without waiting. */
  epgNow(id: number) {
    return this.epgs.get(id)?.v;
  }

  private zone?: Promise<string | undefined>;
  /** Programmes already broadcast that the server can send again; `keep` sorts out what is worth storing. */
  async past(c: LiveStream, keep: (e: EpgItem) => boolean): Promise<PastItem[]> {
    this.zone ??= this.auth().then((a) => a.server_info?.timezone, () => undefined);
    const zone = await this.zone;
    const list = arr((await this.call('get_simple_data_table', { stream_id: c.id }))?.epg_listings);
    const now = Date.now();
    const from = now - (c.days || 7) * DAY;
    // Panels that mark what they kept are believed; the others keep everything.
    const marked = list.some((e) => num(e.has_archive));
    const out: PastItem[] = [];
    for (const e of list) {
      const start = num(e.start_timestamp) * 1000;
      const end = num(e.stop_timestamp) * 1000;
      if (end > now || start < from || end <= start || (marked && !num(e.has_archive))) continue;
      const item = { title: b64(str(e.title)), desc: b64(str(e.description)), start, end };
      if (keep(item)) out.push({ ...item, at: serverTime(start, zone) ?? str(e.start).slice(0, 16).replace(' ', ':').replace(/:(\d\d)$/, '-$1') });
    }
    return out;
  }
  /** Addresses of a replay, {start} and {minutes} to fill in; which one works depends on the panel. */
  replayUrls(id: number) {
    const path = `${this.base}/timeshift/${this.cred}/{minutes}/{start}/${id}`;
    const q = new URLSearchParams({ username: this.acc.username, password: this.acc.password, stream: String(id) });
    return { ts: `${path}.ts`, hls: `${path}.m3u8`, old: `${this.base}/streaming/timeshift.php?${q}&start={start}&duration={minutes}` };
  }

  liveUrl(id: number, ext: 'ts' | 'm3u8') {
    return `${this.base}/live/${this.cred}/${id}.${ext}`;
  }
  movieUrl(id: number, ext: string) {
    return `${this.base}/movie/${this.cred}/${id}.${ext || 'mp4'}`;
  }
  episodeUrl(id: string, ext: string) {
    return `${this.base}/series/${this.cred}/${id}.${ext || 'mp4'}`;
  }

  refresh() {
    return clearCache(this.acc.id + ':');
  }
}
