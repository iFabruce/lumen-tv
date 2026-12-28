import { locale, translate } from '../lib/i18n';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { Movie, Xtream } from '../lib/xtream';
import { fmtTime, matcher, norm, useAsync, pretty } from '../lib/hooks';
import { progressKey, progressStore, forgetProgress, resumeAt, saveProgress, useFavs, useStore, useUi, watched } from '../lib/storage';
import { trends } from '../lib/trends';
import { PlayerOverlay } from '../components/Player';
import { VirtualGrid } from '../components/VirtualGrid';
import { CategoryPanel, Empty, ErrorState, FavButton, Img, Modal, SearchBox, imgSrc, type CatItem } from '../components/ui';
import { Icon } from '../components/Icon';
import { Ambient } from '../components/Ambient';
import { PosterCard, SortSelect, sortItems, type SortKey } from './shared';
import { isNative, isTv, playNative } from '../lib/native';
import { focusSoon, useRequest } from '../lib/voice';

const ALL = '__all';
const FAV = '__fav';
const RESUME = '__resume';
const HOT = '__hot';
const FRESH = '__fresh';

export function MoviesView({ api }: { api: Xtream }) {
  const accId = api.acc.id;
  const cats = useAsync(() => api.vodCategories(), [api]);
  const all = useAsync(() => api.movies(), [api]);
  const charts = useAsync(() => trends(api), [api]);
  const favs = useFavs(accId, 'movie');
  const [progress] = useStore(progressStore);
  const [catId, setCatId] = useUi(`vod.cat.${accId}`, ALL);
  const [sort, setSort] = useUi('vod.sort', 'added');
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.trim());
  const [detail, setDetail] = useState<{ movie: Movie; play?: boolean } | null>(null);

  const movies = all.data ?? [];
  const index = useMemo(() => movies.map((m) => norm(m.name)), [movies]);
  const prog = (m: Movie) => progress[progressKey(accId, 'movie', m.id)];

  const catItems = useMemo<CatItem[]>(() => {
    const counts = new Map<string, number>();
    let fav = 0;
    let resume = 0;
    for (const m of movies) {
      counts.set(m.cat, (counts.get(m.cat) ?? 0) + 1);
      if (favs.has(m.id)) fav++;
      if (resumeAt(progress[progressKey(accId, 'movie', m.id)])) resume++;
    }
    return [
      { id: ALL, label: translate('Tous les films', 'All movies'), count: movies.length, icon: 'grid' },
      ...(charts.data?.hot.length ? [{ id: HOT, label: translate('Tendances', 'Trending'), count: charts.data.hot.length, icon: 'trend' as const }] : []),
      ...(charts.data?.fresh.length ? [{ id: FRESH, label: translate('Viennent de sortir', 'New releases'), count: charts.data.fresh.length, icon: 'spark' as const }] : []),
      { id: RESUME, label: translate('Reprendre', 'Continue watching'), count: resume, icon: 'clock' },
      { id: FAV, label: translate('Favoris', 'Favorites'), count: fav, icon: 'star' },
      ...(cats.data ?? []).filter((c) => counts.get(c.id)).map((c) => ({ id: c.id, label: c.name, count: counts.get(c.id) })),
    ];
  }, [movies, cats.data, charts.data, favs, progress, accId]);

  const list = useMemo(() => {
    let base: Movie[];
    if (dq) {
      const m = matcher(dq);
      base = movies.filter((_, i) => m(index[i]));
    } else if (catId === RESUME) {
      return movies
        .filter((m) => resumeAt(progress[progressKey(accId, 'movie', m.id)]))
        .sort((a, b) => progress[progressKey(accId, 'movie', b.id)].t - progress[progressKey(accId, 'movie', a.id)].t);
    } else if (catId === HOT || catId === FRESH) {
      const ids = (catId === HOT ? charts.data?.hot : charts.data?.fresh) ?? [];
      const at = new Map(ids.map((id, i) => [id, i]));
      return movies.filter((m) => at.has(m.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
    } else if (catId === FAV) base = movies.filter((m) => favs.has(m.id));
    else if (catId === ALL) base = movies;
    else base = movies.filter((m) => m.cat === catId);
    return sortItems(base, sort as SortKey, (m) => m.added);
  }, [movies, index, dq, catId, charts.data, favs, sort, progress, accId]);

  // Film or search asked by voice from the phone.
  useRequest('movies', !!all.data, (r) => {
    setQ(r.query ?? '');
    setDetail(null);
    if (r.query) return focusSoon('.poster');
    const m = movies.find((x) => x.id === r.id);
    if (m) setDetail({ movie: m, play: r.play });
  });

  const heading = dq ? translate(`Résultats pour « ${dq} »`, "Results for “{0}”", dq) : (catItems.find((c) => c.id === catId)?.label ?? translate('Films', 'Movies'));

  return (
    <div className="library">
      <CategoryPanel title={translate("Films", 'Movies')} items={catItems} active={dq ? '' : catId} loading={cats.loading || all.loading} onSelect={(id) => (setQ(''), setCatId(id))} />
      <section className="lib-main">
        <header className="lib-top">
          <div>
            <h2 className="truncate">{heading}</h2>
            <span className="muted">{list.length.toLocaleString(locale)} {translate('films', 'movies')}</span>
          </div>
          <div className="lib-actions">
            <SearchBox value={q} onChange={setQ} placeholder={translate("Rechercher un film", 'Search movies')} />
            {(dq || ![RESUME, HOT, FRESH].includes(catId)) && <SortSelect value={sort} onChange={setSort} />}
          </div>
        </header>
        {all.error ? (
          <ErrorState message={all.error} onRetry={all.reload} />
        ) : all.loading ? (
          <div className="skel-grid">
            {Array.from({ length: 18 }, (_, i) => (
              <div key={i} className="skel skel-poster" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <Empty icon={catId === FAV ? 'star' : catId === RESUME ? 'clock' : 'search'} title={translate("Rien à afficher ici", 'Nothing to show here')} />
        ) : (
          <VirtualGrid
            key={dq + '|' + catId + '|' + sort}
            className="poster-scroll"
            items={list}
            getKey={(m) => m.id}
            minWidth={isTv ? 128 : 158}
            aspect={1.5}
            extra={46}
            gap={18}
            padding={24}
            render={(m) => {
              return (
                <PosterCard
                  title={m.name}
                  image={m.icon}
                  rating={m.rating}
                  progress={watched(prog(m))}
                  fav={favs.has(m.id)}
                  onFav={() => favs.toggle(m.id)}
                  onClick={() => setDetail({ movie: m })}
                />
              );
            }}
          />
        )}
      </section>

      {detail && <MovieSheet key={detail.movie.id} api={api} movie={detail.movie} autoPlay={detail.play} onClose={() => setDetail(null)} />}
    </div>
  );
}

/** Film page with everything it needs to play: used by the library and the home page. */
export function MovieSheet({ api, movie, autoPlay, onClose }: { api: Xtream; movie: Movie; autoPlay?: boolean; onClose: () => void }) {
  const key = progressKey(api.acc.id, 'movie', movie.id);
  const favs = useFavs(api.acc.id, 'movie');
  const [progress] = useStore(progressStore);
  const [playing, setPlaying] = useState<{ startAt: number; ext: string } | null>(null);
  const resume = resumeAt(progress[key]);

  const play = (startAt: number, ext: string) => {
    if (!isNative) return setPlaying({ startAt, ext });
    playNative({ live: false, index: 0, startAt, items: [{ url: api.movieUrl(movie.id, ext), title: movie.name, key }] });
  };
  useEffect(() => {
    if (autoPlay) play(resume, movie.ext);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <MovieDetail api={api} movie={movie} resume={resume} fav={favs.has(movie.id)} onFav={() => favs.toggle(movie.id)} onClose={onClose} onPlay={play} onForget={() => forgetProgress(key)} />
      {playing && (
        <PlayerOverlay
          sources={[api.movieUrl(movie.id, playing.ext)]}
          title={movie.name}
          startAt={playing.startAt}
          onProgress={(pos, dur) => saveProgress(key, pos, dur)}
          onEnded={() => setPlaying(null)}
          onClose={() => setPlaying(null)}
        />
      )}
    </>
  );
}

function MovieDetail({
  api,
  movie,
  resume,
  fav,
  onFav,
  onClose,
  onPlay,
  onForget,
}: {
  api: Xtream;
  movie: Movie;
  resume: number;
  fav: boolean;
  onFav: () => void;
  onClose: () => void;
  onPlay: (startAt: number, ext: string) => void;
  onForget: () => void;
}) {
  const info = useAsync(() => api.movieInfo(movie.id), [api, movie.id]);
  const i = info.data;
  const ext = i?.ext || movie.ext;
  const meta = [i?.release?.slice(0, 4), i?.duration?.replace(/^00:/, ''), i?.genre].filter(Boolean);
  const rating = i?.rating || movie.rating;

  return (
    <Modal onClose={onClose} className="detail" label={movie.name}>
      <Ambient src={imgSrc(i?.backdrop || movie.icon)} />
      <div className="detail-hero" style={{ backgroundImage: i?.backdrop ? `url("${imgSrc(i.backdrop)}")` : undefined }}>
        <div className="detail-shade" />
      </div>
      <div className="detail-body">
        <Img src={i?.poster || movie.icon} alt={movie.name} className="detail-poster" />
        <div className="detail-info">
          <h2>{pretty(movie.name)}</h2>
          <div className="detail-meta">
            {rating > 0 && (
              <span className="rating">
                <Icon name="star" size={14} filled /> {rating.toFixed(1)}
              </span>
            )}
            {meta.map((m) => (
              <span key={m}>{m}</span>
            ))}
          </div>
          <div className="detail-actions">
            {resume > 0 && (
              <button className="btn primary" data-autofocus="" onClick={() => onPlay(resume, ext)}>
                <Icon name="play" size={18} /> {translate('Reprendre à', 'Resume at')} {fmtTime(resume)}
              </button>
            )}
            <button className={`btn ${resume ? '' : 'primary'}`} data-autofocus={resume ? undefined : ''} onClick={() => onPlay(0, ext)}>
              <Icon name={resume ? 'refresh' : 'play'} size={18} /> {resume ? translate('Depuis le début', 'Start over') : translate('Lecture', 'Play')}
            </button>
            <FavButton on={fav} onToggle={onFav} className="lg" />
            {resume > 0 && (
              <button className="btn ghost" onClick={onForget}>
                {translate('Retirer de « Reprendre »', 'Remove from Continue watching')}
              </button>
            )}
          </div>
          {info.loading ? (
            <>
              <div className="skel skel-line" />
              <div className="skel skel-line" />
              <div className="skel skel-line short" />
            </>
          ) : (
            <>
              {i?.plot && <p className="plot">{i.plot}</p>}
              {i?.director && (
                <p className="credits">
                  <b>{translate('Réalisation', 'Director')}</b> {i.director}
                </p>
              )}
              {i?.cast && (
                <p className="credits">
                  <b>{translate('Avec', 'Cast')}</b> {i.cast}
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
