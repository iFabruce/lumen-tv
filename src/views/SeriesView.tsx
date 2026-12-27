import { locale, translate } from '../lib/i18n';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { Episode, Show, ShowInfo, Xtream } from '../lib/xtream';
import { matcher, norm, useAsync, pretty } from '../lib/hooks';
import {
  progressKey,
  forgetProgress,
  isDone,
  progressStore,
  resumeAt,
  saveProgress,
  seriesResumeStore,
  settingsStore,
  useFavs,
  useStore,
  useUi,
} from '../lib/storage';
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

const epLabel = (e: Episode) => `S${e.season.padStart(2, '0')} · E${String(e.num).padStart(2, '0')}`;

interface Playing {
  show: Show;
  info: ShowInfo;
  ep: Episode;
  startAt: number;
}

export function SeriesView({ api }: { api: Xtream }) {
  const accId = api.acc.id;
  const cats = useAsync(() => api.seriesCategories(), [api]);
  const all = useAsync(() => api.shows(), [api]);
  const favs = useFavs(accId, 'series');
  const [resumes] = useStore(seriesResumeStore);
  const [catId, setCatId] = useUi(`series.cat.${accId}`, ALL);
  const [sort, setSort] = useUi('series.sort', 'added');
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.trim());
  const [detail, setDetail] = useState<Show | null>(null);

  const shows = all.data ?? [];
  const index = useMemo(() => shows.map((s) => norm(s.name)), [shows]);
  const rKey = (id: number) => `${accId}|${id}`;

  const catItems = useMemo<CatItem[]>(() => {
    const counts = new Map<string, number>();
    let fav = 0;
    let resume = 0;
    for (const s of shows) {
      counts.set(s.cat, (counts.get(s.cat) ?? 0) + 1);
      if (favs.has(s.id)) fav++;
      if (resumes[`${accId}|${s.id}`]) resume++;
    }
    return [
      { id: ALL, label: translate('Toutes les séries', 'All series'), count: shows.length, icon: 'grid' },
      { id: RESUME, label: translate('En cours', 'In progress'), count: resume, icon: 'clock' },
      { id: FAV, label: translate('Favoris', 'Favorites'), count: fav, icon: 'star' },
      ...(cats.data ?? []).filter((c) => counts.get(c.id)).map((c) => ({ id: c.id, label: c.name, count: counts.get(c.id) })),
    ];
  }, [shows, cats.data, favs, resumes, accId]);

  const list = useMemo(() => {
    let base: Show[];
    if (dq) {
      const m = matcher(dq);
      base = shows.filter((_, i) => m(index[i]));
    } else if (catId === RESUME) {
      return shows.filter((s) => resumes[`${accId}|${s.id}`]).sort((a, b) => resumes[`${accId}|${b.id}`].t - resumes[`${accId}|${a.id}`].t);
    } else if (catId === FAV) base = shows.filter((s) => favs.has(s.id));
    else if (catId === ALL) base = shows;
    else base = shows.filter((s) => s.cat === catId);
    return sortItems(base, sort as SortKey, (s) => s.updated);
  }, [shows, index, dq, catId, favs, sort, resumes, accId]);

  // Series or search asked by voice from the phone.
  useRequest('series', !!all.data, (r) => {
    setQ(r.query ?? '');
    setDetail(r.query ? null : (shows.find((s) => s.id === r.id) ?? null));
    if (r.query) focusSoon('.poster');
  });

  const heading = dq ? translate(`Résultats pour « ${dq} »`, "Results for “{0}”", dq) : (catItems.find((c) => c.id === catId)?.label ?? translate('Séries', 'Series'));

  return (
    <div className="library">
      <CategoryPanel title={translate("Séries", 'Series')} items={catItems} active={dq ? '' : catId} loading={cats.loading || all.loading} onSelect={(id) => (setQ(''), setCatId(id))} />
      <section className="lib-main">
        <header className="lib-top">
          <div>
            <h2 className="truncate">{heading}</h2>
            <span className="muted">{list.length.toLocaleString(locale)} {translate('séries', 'series')}</span>
          </div>
          <div className="lib-actions">
            <SearchBox value={q} onChange={setQ} placeholder={translate("Rechercher une série", 'Search series')} />
            {catId !== RESUME && <SortSelect value={sort} onChange={setSort} />}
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
            getKey={(s) => s.id}
            minWidth={isTv ? 128 : 158}
            aspect={1.5}
            extra={62}
            gap={18}
            padding={24}
            render={(s) => (
              <PosterCard
                title={s.name}
                image={s.icon}
                rating={s.rating}
                sub={resumes[rKey(s.id)]?.label ?? [s.year, s.genre.split(/[,/]/)[0]].filter(Boolean).join(' · ')}
                fav={favs.has(s.id)}
                onFav={() => favs.toggle(s.id)}
                onClick={() => setDetail(s)}
              />
            )}
          />
        )}
      </section>

      {detail && <ShowSheet key={detail.id} api={api} show={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}

/** Series page with everything it needs to play: used by the library and the home page. */
export function ShowSheet({ api, show, autoPlay, onClose }: { api: Xtream; show: Show; autoPlay?: boolean; onClose: () => void }) {
  const accId = api.acc.id;
  const favs = useFavs(accId, 'series');
  const [resumes, setResumes] = useStore(seriesResumeStore);
  const [settings] = useStore(settingsStore);
  const [playing, setPlaying] = useState<Playing | null>(null);
  const rKey = (id: number) => `${accId}|${id}`;

  const markResume = (show: Show, ep: Episode) =>
    setResumes((r) => ({ ...r, [rKey(show.id)]: { epId: ep.id, season: ep.season, label: epLabel(ep), t: Date.now() } }));

  const startEpisode = (show: Show, info: ShowInfo, ep: Episode, startAt: number) => {
    markResume(show, ep);
    if (!isNative) return setPlaying({ show, info, ep, startAt });
    // Android: the native player chains the following episodes itself.
    const all = info.seasons.flatMap((s) => s.episodes);
    const from = all.findIndex((e) => e.id === ep.id);
    const queue = settings.autoNext ? all.slice(from) : [ep];
    playNative({
        live: false,
        index: 0,
        startAt,
        items: queue.map((e) => ({
          url: api.episodeUrl(e.id, e.ext),
          title: show.name,
          subtitle: `${epLabel(e)}${e.title ? ' — ' + e.title : ''}`,
          key: progressKey(accId, 'ep', e.id),
          mark: { show: rKey(show.id), epId: e.id, season: e.season, label: epLabel(e) },
        })),
      });
  };

  const flat = playing ? playing.info.seasons.flatMap((s) => s.episodes) : [];
  const pos = playing ? flat.findIndex((e) => e.id === playing.ep.id) : -1;
  const nextEp = pos >= 0 ? flat[pos + 1] : undefined;
  const prevEp = pos > 0 ? flat[pos - 1] : undefined;

  return (
    <>
      <ShowDetail
          api={api}
          show={show}
          fav={favs.has(show.id)}
          onFav={() => favs.toggle(show.id)}
          onClose={onClose}
          onPlay={(info, ep, startAt) => startEpisode(show, info, ep, startAt)}
          lastEp={resumes[rKey(show.id)]?.epId}
          autoPlay={autoPlay}
          onForget={(ep) => forgetProgress(progressKey(accId, 'ep', ep), rKey(show.id))}
        />

      {playing && (
        <PlayerOverlay
          sources={[api.episodeUrl(playing.ep.id, playing.ep.ext)]}
          title={playing.show.name}
          subtitle={`${epLabel(playing.ep)}${playing.ep.title ? ' — ' + playing.ep.title : ''}`}
          startAt={playing.startAt}
          onProgress={(p, d) => saveProgress(progressKey(accId, 'ep', playing.ep.id), p, d)}
          onEnded={() => {
            if (settings.autoNext && nextEp) startEpisode(playing.show, playing.info, nextEp, 0);
            else setPlaying(null);
          }}
          onNext={nextEp ? () => startEpisode(playing.show, playing.info, nextEp, 0) : undefined}
          onPrev={prevEp ? () => startEpisode(playing.show, playing.info, prevEp, 0) : undefined}
          onClose={() => setPlaying(null)}
        />
      )}
    </>
  );
}

function ShowDetail({
  api,
  show,
  fav,
  onFav,
  onClose,
  onPlay,
  lastEp,
  autoPlay,
  onForget,
}: {
  api: Xtream;
  show: Show;
  fav: boolean;
  onFav: () => void;
  onClose: () => void;
  onPlay: (info: ShowInfo, ep: Episode, startAt: number) => void;
  lastEp?: string;
  autoPlay?: boolean;
  onForget: (ep: string) => void;
}) {
  const info = useAsync(() => api.showInfo(show.id), [api, show.id]);
  const [progress] = useStore(progressStore);
  const [season, setSeason] = useState<string | null>(null);
  const i = info.data;

  const resumeEp = useMemo(() => {
    if (!i || !lastEp) return undefined;
    const flat = i.seasons.flatMap((s) => s.episodes);
    const idx = flat.findIndex((e) => e.id === lastEp);
    if (idx < 0) return undefined;
    const p = progress[progressKey(api.acc.id, 'ep', lastEp)];
    // Finished: offer the next one.
    if (isDone(p) && flat[idx + 1]) return { ep: flat[idx + 1], at: 0 };
    return { ep: flat[idx], at: resumeAt(p) };
  }, [i, lastEp, progress, api.acc.id]);

  useEffect(() => {
    if (i && season == null) setSeason(resumeEp?.ep.season ?? i.seasons[0]?.num ?? null);
  }, [i, season, resumeEp]);

  // From "Reprendre": straight to the episode, once.
  const auto = useRef(autoPlay);
  useEffect(() => {
    if (!auto.current || !i || !resumeEp) return;
    auto.current = false;
    onPlay(i, resumeEp.ep, resumeEp.at);
  }, [i, resumeEp, onPlay]);

  const current = i?.seasons.find((s) => s.num === season);
  const rating = i?.rating || show.rating;
  const meta = [i?.release?.slice(0, 4) || show.year, i?.seasons.length ? translate(`${i.seasons.length} saison${i.seasons.length > 1 ? "s" : ""}`, "Seasons: {0}", i.seasons.length) : '', i?.genre || show.genre].filter(Boolean);

  return (
    <Modal onClose={onClose} className="detail" label={show.name}>
      <Ambient src={imgSrc(i?.backdrop || show.icon)} />
      <div className="detail-hero" style={{ backgroundImage: i?.backdrop ? `url("${imgSrc(i.backdrop)}")` : undefined }}>
        <div className="detail-shade" />
      </div>
      <div className="detail-body">
        <Img src={i?.cover || show.icon} alt={show.name} className="detail-poster" />
        <div className="detail-info">
          <h2>{pretty(show.name)}</h2>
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
            {i && (resumeEp || i.seasons[0]) && (
              <button
                className="btn primary"
                data-autofocus=""
                onClick={() => (resumeEp ? onPlay(i, resumeEp.ep, resumeEp.at) : onPlay(i, i.seasons[0].episodes[0], 0))}
              >
                <Icon name="play" size={18} />
                {resumeEp ? `${resumeEp.at ? translate('Reprendre', 'Continue watching') : translate('Lire', 'Play')} ${epLabel(resumeEp.ep)}` : translate('Lire S01 · E01', 'Play S01 · E01')}
              </button>
            )}
            <FavButton on={fav} onToggle={onFav} className="lg" />
            {lastEp && (
              <button className="btn ghost" onClick={() => onForget(lastEp)}>
                {translate('Retirer de « Reprendre »', 'Remove from Continue watching')}
              </button>
            )}
          </div>
          {info.loading ? (
            <>
              <div className="skel skel-line" />
              <div className="skel skel-line short" />
            </>
          ) : info.error ? (
            <p className="muted">{info.error}</p>
          ) : (
            i?.plot && <p className="plot">{i.plot}</p>
          )}
        </div>
      </div>

      {i && i.seasons.length > 0 && (
        <div className="episodes">
          <div className="season-tabs">
            {i.seasons.map((s) => (
              <button key={s.num} className={`chip ${s.num === season ? 'active' : ''}`} onClick={() => setSeason(s.num)}>
                {translate('Saison', 'Season')} {s.num}
              </button>
            ))}
          </div>
          <div className="ep-list">
            {current?.episodes.map((e) => {
              const p = progress[progressKey(api.acc.id, 'ep', e.id)];
              const ratio = p?.dur ? Math.min(1, p.pos / p.dur) : 0;
              return (
                <button key={e.id} className={`ep ${e.id === lastEp ? 'last' : ''}`} onClick={() => onPlay(i, e, resumeAt(p))}>
                  <div className="ep-thumb">
                    <Img src={e.image || i.backdrop || i.cover} alt={e.title || translate(`Épisode ${e.num}`, "Episode {0}", e.num)} />
                    <span className="ep-play">
                      <Icon name="play" size={18} />
                    </span>
                    {ratio > 0 && (
                      <div className="poster-progress">
                        <div style={{ width: `${ratio * 100}%` }} />
                      </div>
                    )}
                  </div>
                  <div className="ep-text">
                    <div className="ep-title">
                      <span className="ep-num">{e.num}</span>
                      <span className="truncate">{e.title || translate(`Épisode ${e.num}`, "Episode {0}", e.num)}</span>
                      {ratio > 0.95 && <Icon name="check" size={15} className="ep-done" />}
                    </div>
                    {e.duration && <span className="muted small">{e.duration.replace(/^00:/, '')}</span>}
                    {e.plot && <p className="ep-plot">{e.plot}</p>}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </Modal>
  );
}
