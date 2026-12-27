// What people watch at the moment, found again in the subscription's catalogue.
// Two public charts, no key and nothing about the user sent: Apple's film chart
// for France (French titles) and Cinemeta's popular films (TMDB numbers).
import { translate } from './i18n';
import { cached } from './cache';
import { isSportCategory } from './replays';
import { titleTokens } from './speech';
import { proxied, type Movie, type Xtream } from './xtream';

const H12 = 12 * 3600e3;
const DAY = 24 * 3600e3;
/** "Vient de sortir" goes back this far. */
const FRESH = 270 * DAY;

interface Hit {
  title: string;
  year: number;
  released?: string;
  tmdb?: number;
}

async function json(url: string) {
  const r = await fetch(proxied(url));
  if (!r.ok) throw new Error(String(r.status));
  return r.json();
}

const apple = async (): Promise<Hit[]> =>
  (await json('https://itunes.apple.com/fr/rss/topmovies/limit=100/json')).feed.entry.map((e: any) => {
    const released = String(e['im:releaseDate']?.label ?? '').slice(0, 10);
    return { title: String(e['im:name'].label), year: Number(released.slice(0, 4)), released };
  });

const cinemeta = async (): Promise<Hit[]> =>
  (await json('https://v3-cinemeta.strem.io/catalog/movie/top.json')).metas.map((m: any) => ({
    title: String(m.name),
    year: parseInt(m.releaseInfo, 10) || 0,
    released: m.released ? String(m.released).slice(0, 10) : undefined,
    tmdb: Number(m.moviedb_id) || undefined,
  }));

const chart = () =>
  cached('public:chart', H12, async () => {
    const lists = (await Promise.allSettled([apple(), cinemeta()])).flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    if (!lists.length) throw new Error(translate('Tendances indisponibles', 'Trending titles unavailable'));
    const out: Hit[] = [];
    for (let i = 0; i < 100; i++) for (const l of lists) if (l[i]) out.push(l[i]);
    return out;
  });

const keyOf = (name: string) => titleTokens(name).join(' ');
/** Between two versions of a film: French first, then the last one added. */
const better = (a: Movie, b?: Movie) => !b || Number(/^\W*(FR|VF)\b/.test(a.name)) - Number(/^\W*(FR|VF)\b/.test(b.name)) > 0 || (/^\W*(FR|VF)\b/.test(a.name) === /^\W*(FR|VF)\b/.test(b.name) && a.added > b.added);

export interface Trends {
  /** Film ids, best first. */
  hot: number[];
  fresh: number[];
}

/** Both lists, kept half a day. Works through big catalogues in slices so the interface never freezes. */
export const trends = (api: Xtream) =>
  cached(`${api.acc.id}:trends`, H12, async (): Promise<Trends> => {
    const [all, cats, hits] = await Promise.all([api.movies(), api.vodCategories().catch(() => []), chart().catch((): Hit[] => [])]);
    const sport = new Set(cats.filter((c) => isSportCategory(c.name)).map((c) => c.id));
    const movies = all.filter((m) => !sport.has(m.cat));
    const wanted = new Map<string, number[]>();
    const byTmdb = new Map<number, number>();
    hits.forEach((h, i) => {
      const k = keyOf(h.title);
      wanted.set(k, [...(wanted.get(k) ?? []), i]);
      if (h.tmdb) byTmdb.set(h.tmdb, i);
    });

    const found = new Map<number, Movie>();
    for (let i = 0; i < movies.length && hits.length; i++) {
      if (i % 1500 === 1499) await new Promise((go) => setTimeout(go));
      const m = movies[i];
      const at =
        (m.tmdb ? byTmdb.get(m.tmdb) : undefined) ??
        // Same title: the year tells a remake from the original.
        wanted.get(keyOf(m.name))?.find((h) => !m.year || !hits[h].year || Math.abs(m.year - hits[h].year) <= 1);
      if (at != null && better(m, found.get(at))) found.set(at, m);
    }

    const now = Date.now();
    const dates = new Map<number, string>();
    for (const [at, m] of found) if (hits[at].released) dates.set(m.id, hits[at].released!);
    const oldest = new Date(now - FRESH).getFullYear();
    const fresh = new Map<string, { m: Movie; k: number }>();
    const candidates: { m: Movie; k: number }[] = [];
    for (const m of movies) {
      const known = Date.parse(dates.get(m.id) || m.released || '');
      if (known ? known > now || known < now - FRESH : !m.year || m.year < oldest || m.year > new Date(now).getFullYear()) continue;
      candidates.push({ m, k: known || Math.min(now, m.added * 1000) });
    }
    candidates.sort((a, b) => b.k - a.k);
    for (const c of candidates) {
      if (fresh.size >= 40) break;
      const k = keyOf(c.m.name);
      if (better(c.m, fresh.get(k)?.m)) fresh.set(k, fresh.has(k) ? { m: c.m, k: fresh.get(k)!.k } : c);
    }

    // The two charts name some films twice (French and original title).
    const hot = [...new Set([...found].sort((a, b) => a[0] - b[0]).map(([, m]) => m.id))].slice(0, 40);
    return { hot, fresh: [...fresh.values()].map((c) => c.m.id) };
  });
