import { translate } from '../lib/i18n';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { EpgItem, LiveStream, Movie, Show, Xtream } from '../lib/xtream';
import { clock, pretty, useAsync } from '../lib/hooks';
import { playLiveNative, recentStore } from '../lib/live';
import { isNative } from '../lib/native';
import { progressKey, progressStore, resumeAt, seriesResumeStore, useFavs, useStore, watched } from '../lib/storage';
import { isSportCategory } from '../lib/replays';
import { trends } from '../lib/trends';
import { setArt } from '../components/Ambient';
import { request } from '../lib/voice';
import { Empty, ErrorState, Img, imgSrc } from '../components/ui';
import { Icon, Loading } from '../components/Icon';
import { MovieSheet } from './MoviesView';
import { ShowSheet } from './SeriesView';

type Item = { kind: 'movie'; m: Movie } | { kind: 'show'; s: Show } | { kind: 'live'; c: LiveStream };
const idOf = (i: Item) => (i.kind === 'movie' ? `m${i.m.id}` : i.kind === 'show' ? `s${i.s.id}` : `c${i.c.id}`);

const top = <T,>(list: T[], n: number, key: (x: T) => number) => {
  // Partial selection: catalogues can hold 100 000 titles.
  const out: { k: number; x: T }[] = [];
  for (const x of list) {
    const k = key(x);
    if (!(k > 0) || (out.length === n && k <= out[n - 1].k)) continue;
    let i = out.length;
    while (i && out[i - 1].k < k) i--;
    out.splice(i, 0, { k, x });
    if (out.length > n) out.pop();
  }
  return out.map((o) => o.x);
};

/** Home: the picture of the focused title fills the top, rows of titles below. */
export function HomeView({ api, onOpen }: { api: Xtream; onOpen: (tab: string) => void }) {
  const acc = api.acc.id;
  const live = useAsync(() => api.liveStreams(), [api]);
  const cats = useAsync(() => api.liveCategories(), [api]);
  const vod = useAsync(() => api.movies(), [api]);
  const ser = useAsync(() => api.shows(), [api]);
  const vodCats = useAsync(() => api.vodCategories(), [api]);
  const charts = useAsync(() => trends(api), [api]);
  const favs = useFavs(acc, 'live');
  const [recent] = useStore(recentStore);
  const [progress] = useStore(progressStore);
  const [resumes] = useStore(seriesResumeStore);
  const [focused, setFocused] = useState<Item | null>(null);
  const [movie, setMovie] = useState<{ m: Movie; play?: boolean } | null>(null);
  const [show, setShow] = useState<{ s: Show; play?: boolean } | null>(null);

  const channels = useMemo(() => {
    const all = live.data ?? [];
    const byId = new Map(all.map((c) => [c.id, c]));
    const mine = [...new Set([...(recent[acc] ?? []), ...all.filter((c) => favs.has(c.id)).map((c) => c.id)])]
      .map((id) => byId.get(id))
      .filter((c): c is LiveStream => !!c)
      .slice(0, 18);
    return { mine: mine.length > 0, list: mine.length ? mine : all.slice(0, 12) };
  }, [live.data, recent, favs, acc]);

  const rows = useMemo(() => {
    const sport = new Set((vodCats.data ?? []).filter((c) => isSportCategory(c.name)).map((c) => c.id));
    const movies = vod.data ?? [];
    const films = sport.size ? movies.filter((x) => !sport.has(x.cat)) : movies;
    const shows = ser.data ?? [];
    const going = [
      ...movies.flatMap((m) => {
        const p = progress[progressKey(acc, 'movie', m.id)];
        return p && resumeAt(p) ? [{ t: p.t, i: { kind: 'movie', m } as Item }] : [];
      }),
      ...shows.flatMap((s) => {
        const r = resumes[`${acc}|${s.id}`];
        return r ? [{ t: r.t, i: { kind: 'show', s } as Item }] : [];
      }),
    ]
      .sort((a, b) => b.t - a.t)
      .slice(0, 16)
      .map((x) => x.i);
    const m = (list: Movie[]) => list.map((x): Item => ({ kind: 'movie', m: x }));
    const s = (list: Show[]) => list.map((x): Item => ({ kind: 'show', s: x }));
    const byId = new Map((charts.data ? [...charts.data.hot, ...charts.data.fresh] : []).map((id) => [id, undefined as Movie | undefined]));
    if (byId.size) for (const x of movies) if (byId.has(x.id)) byId.set(x.id, x);
    const pick = (ids: number[] = []) => m(ids.flatMap((id) => byId.get(id) ?? []).slice(0, 24));
    return [
      { title: translate('Reprendre', 'Continue watching'), items: going },
      { title: translate('Tendances du moment', 'Trending now'), items: pick(charts.data?.hot) },
      { title: translate('Viennent de sortir', 'New releases'), items: pick(charts.data?.fresh) },
      { title: translate('Films ajoutés récemment', 'Recently added movies'), items: m(top(films, 18, (x) => x.added)) },
      { title: translate('Nouveaux épisodes', 'New episodes'), items: s(top(shows, 18, (x) => x.updated)) },
      { title: translate('Films les mieux notés', 'Top-rated movies'), items: m(top(films, 18, (x) => (x.rating <= 9.6 ? x.rating : 0))) },
    ].filter((r) => r.items.length);
  }, [vod.data, ser.data, charts.data, vodCats.data, progress, resumes, acc]);

  const loading = live.loading || vod.loading || ser.loading;
  const first: Item | null = rows[0]?.items[0] ?? (channels.list[0] ? { kind: 'live', c: channels.list[0] } : null);
  const category = (id: string) => cats.data?.find((c) => c.id === id)?.name;

  const open = (i: Item, play?: boolean) => {
    if (i.kind === 'movie') setMovie({ m: i.m, play });
    else if (i.kind === 'show') setShow({ s: i.s, play });
    else if (isNative) playLiveNative(api, i.c, channels.list, category);
    else void request({ tab: 'live', id: i.c.id, play: true });
  };

  if (live.error && vod.error && ser.error)
    return <ErrorState message={live.error} onRetry={() => (live.reload(), vod.reload(), ser.reload())} />;

  if (loading && !rows.length) return <Loading />;

  const channelRow = channels.list.length > 0 && (
    <Row key="live" title={channels.mine ? translate('Vos chaînes', 'Your channels') : translate('En direct', 'Live')} action={{ label: translate('Guide TV', 'TV guide'), run: () => onOpen('guide') }}>
      {channels.list.map((c) => (
        <ChannelTile key={c.id} api={api} c={c} onFocus={() => setFocused({ kind: 'live', c })} onOpen={() => open({ kind: 'live', c })} />
      ))}
    </Row>
  );

  return (
    <div className="home">
      <Hero api={api} item={focused ?? first} category={category} />
      <div className="home-rows">
            {rows[0]?.title !== translate('Reprendre', 'Continue watching') && channelRow}
            {rows.map((r, n) => (
              <div key={r.title}>
                <Row title={r.title}>
                  {r.items.map((i) => (
                    <Card
                      key={idOf(i)}
                      item={i}
                      note={i.kind === 'show' ? resumes[`${acc}|${i.s.id}`]?.label : undefined}
                      ratio={i.kind === 'movie' ? watched(progress[progressKey(acc, 'movie', i.m.id)]) : 0}
                      onFocus={() => setFocused(i)}
                      onOpen={() => open(i, r.title === translate('Reprendre', 'Continue watching'))} // straight back to where it stopped
                    />
                  ))}
                </Row>
                {n === 0 && r.title === translate('Reprendre', 'Continue watching') && channelRow}
              </div>
            ))}
            {!rows.length && !channels.list.length && <Empty icon="tv" title={translate("Votre abonnement ne contient encore rien à afficher", 'Your subscription has no content yet')} />}
      </div>
      {movie && <MovieSheet api={api} movie={movie.m} autoPlay={movie.play} onClose={() => setMovie(null)} />}
      {show && <ShowSheet api={api} show={show.s} autoPlay={show.play} onClose={() => setShow(null)} />}
    </div>
  );
}

export function Row({ title, action, children }: { title: string; action?: { label: string; run: () => void }; children: React.ReactNode }) {
  return (
    <section className="row" aria-label={title}>
      <h2>{title}</h2>
      <div className="row-scroll" data-row>
        {children}
        {action && (
          <button className="tile tile-more" onClick={action.run}>
            <Icon name="guide" size={24} />
            {action.label}
          </button>
        )}
      </div>
    </section>
  );
}

const Card = memo(
  function Card({ item, note, ratio, onFocus, onOpen }: { item: Item; note?: string; ratio: number; onFocus: () => void; onOpen: () => void }) {
    const x = item.kind === 'movie' ? item.m : item.kind === 'show' ? item.s : item.c;
    return (
      <button className="card" onFocus={onFocus} onMouseEnter={onFocus} onClick={onOpen} aria-label={note ? `${pretty(x.name)}, ${note}` : pretty(x.name)}>
        <Img src={x.icon} alt={x.name} />
        {note && <span className="card-note">{note}</span>}
        {ratio > 0 && (
          <div className="poster-progress">
            <div style={{ transform: `scaleX(${ratio})` }} />
          </div>
        )}
      </button>
    );
  },
  (a, b) => idOf(a.item) === idOf(b.item) && a.note === b.note && a.ratio === b.ratio,
);

export function useNowNext(api: Xtream, id: number) {
  const [list, setList] = useState<EpgItem[] | undefined>(() => api.epgNow(id));
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let alive = true;
    api.epg(id).then(
      (v) => alive && setList(v),
      () => alive && setList([]),
    );
    const t = window.setInterval(() => setNow(Date.now()), 30e3);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [api, id]);
  const at = list?.findIndex((e) => e.start <= now && e.end > now) ?? -1;
  const cur = at >= 0 ? list![at] : undefined;
  return { loaded: !!list, now, cur, next: list?.find((e) => e.start > now) };
}

function ChannelTile({ api, c, onFocus, onOpen }: { api: Xtream; c: LiveStream; onFocus: () => void; onOpen: () => void }) {
  const { now, cur } = useNowNext(api, c.id);
  return (
    <button className="tile" onFocus={onFocus} onMouseEnter={onFocus} onClick={onOpen} aria-label={`${pretty(c.name)}${cur ? translate(`, en ce moment ${cur.title}`, ", now playing {0}", cur.title) : ''}`}>
      <Img src={c.icon} alt={c.name} fit="contain" className="tile-logo" />
      <span className="tile-text">
        <b>{cur?.title ?? pretty(c.name)}</b>
        {cur && <span>{pretty(c.name)}</span>}
      </span>
      {cur && (
        <span className="progress">
          <span style={{ transform: `scaleX(${(now - cur.start) / (cur.end - cur.start)})` }} />
        </span>
      )}
    </button>
  );
}

interface HeroData {
  id: string;
  title: string;
  meta: string[];
  text: string;
  image?: string;
  logo?: string;
}

/** Text changes at once; the picture follows when the focus rests, and cross-fades. */
function Hero({ api, item, category }: { api: Xtream; item: Item | null; category: (id: string) => string | undefined }) {
  const base = useMemo<HeroData | null>(() => {
    if (!item) return null;
    if (item.kind === 'live') return { id: idOf(item), title: pretty(item.c.name), meta: [category(item.c.cat) ?? ''], text: '', logo: item.c.icon };
    const x = item.kind === 'movie' ? item.m : item.s;
    const year = item.kind === 'show' ? item.s.year : '';
    return { id: idOf(item), title: pretty(x.name), meta: [x.rating ? `${x.rating.toFixed(1)} / 10` : '', year, item.kind === 'show' ? item.s.genre : ''], text: '' };
  }, [item, category]);
  const [data, setData] = useState<HeroData | null>(base);
  const cache = useRef(new Map<string, HeroData>());

  useEffect(() => {
    if (!item || !base) return;
    const known = cache.current.get(base.id);
    setData(known ?? base);
    if (known) return;
    let alive = true;
    const keep = (d: HeroData) => {
      cache.current.set(base.id, d);
      if (alive) setData(d);
    };
    const t = window.setTimeout(() => {
      if (item.kind === 'movie')
        api.movieInfo(item.m.id).then((i) => keep({ ...base, meta: [base.meta[0], i.release.slice(0, 4), i.duration.replace(/^00:/, ''), i.genre], text: i.plot, image: i.backdrop }), () => {});
      else if (item.kind === 'show')
        api.showInfo(item.s.id).then((i) => keep({ ...base, meta: [base.meta[0], i.release.slice(0, 4) || base.meta[1], translate(`${i.seasons.length} saison${i.seasons.length > 1 ? "s" : ""}`, "Seasons: {0}", i.seasons.length), i.genre], text: i.plot, image: i.backdrop }), () => {});
      else
        api.epg(item.c.id).then((l) => {
          const now = Date.now();
          const cur = l.find((e) => e.start <= now && e.end > now);
          const next = l.find((e) => e.start > now);
          if (cur && alive)
            setData({
              ...base,
              title: cur.title,
              meta: [pretty(item.c.name), translate(`${clock(cur.start)} à ${clock(cur.end)}`, "{0} to {1}", clock(cur.start), clock(cur.end)), `${Math.max(1, Math.round((cur.end - now) / 60e3))} ${translate("min restantes", "min left")}`],
              text: cur.desc || (next ? translate(`Ensuite à ${clock(next.start)} : ${next.title}`, "Up next at {0}: {1}", clock(next.start), next.title) : ''),
            });
        }, () => {});
    }, 260);
    return () => {
      alive = false;
      window.clearTimeout(t);
    };
  }, [api, item, base]);

  if (!data) return <div className="hero" />;
  return (
    <div className="hero" aria-live="off">
      <Backdrop src={imgSrc(data.image)} />
      <div className="hero-text" key={data.id}>
        <h1>{data.title}</h1>
        <p className="hero-meta">
          {data.meta.filter(Boolean).map((m) => (
            <span key={m}>{m}</span>
          ))}
        </p>
        <p className="hero-plot">{data.text}</p>
      </div>
      {data.logo && <Img key={data.logo} src={data.logo} alt="" fit="contain" className="hero-logo" />}
    </div>
  );
}

/** Two stacked pictures; the new one is only shown once decoded. */
function Backdrop({ src }: { src?: string }) {
  const [shown, setShown] = useState<{ src?: string; n: number }[]>([]);
  useEffect(() => {
    let alive = true;
    const push = (s?: string) => alive && (setArt(s), setShown((l) => [...l.slice(-1), { src: s, n: (l[l.length - 1]?.n ?? 0) + 1 }]));
    if (!src) push();
    else {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = src;
      img.decode().then(() => push(src), () => push());
    }
    return () => {
      alive = false;
    };
  }, [src]);
  return (
    <div className="hero-art" aria-hidden="true">
      {shown.map((s) => (
        <div key={s.n} style={s.src ? { backgroundImage: `url("${s.src}")` } : undefined} />
      ))}
    </div>
  );
}
