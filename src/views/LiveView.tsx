import { Portal } from '../lib/portal';
import { toast } from '../lib/toast';
import { locale, translate } from '../lib/i18n';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import type { EpgItem, LiveStream, Xtream } from '../lib/xtream';
import { clock, isTyping, matcher, norm, pretty, useAsync } from '../lib/hooks';
import { settingsStore, useFavs, useStore, useUi } from '../lib/storage';
import { Player } from '../components/Player';
import { VirtualGrid } from '../components/VirtualGrid';
import { CategoryPanel, Empty, ErrorState, FavButton, Img, SearchBox, type CatItem } from '../components/ui';
import { Icon } from '../components/Icon';
import { bridge, isNative, isTv } from '../lib/native';
import { addRecent, liveUrls, playLiveNative } from '../lib/live';
import { focusSoon, useRequest } from '../lib/voice';

const ALL = '__all';
const FAV = '__fav';

export function LiveView({ api }: { api: Xtream }) {
  const accId = api.acc.id;
  const cats = useAsync(() => api.liveCategories(), [api]);
  const all = useAsync(() => api.liveStreams(), [api]);
  const [settings] = useStore(settingsStore);
  const favs = useFavs(accId, 'live');
  const [catId, setCatId] = useUi(`live.cat.${accId}`, ALL);
  const [lastId, setLastId] = useUi(`live.last.${accId}`, '');
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.trim());
  const [selId, setSelId] = useState<number | null>(() => Number(lastId) || null);
  const [playId, setPlayId] = useState<number | null>(null);

  const streams = all.data ?? [];
  const index = useMemo(() => streams.map((s) => norm(s.name)), [streams]);
  const byId = useMemo(() => new Map(streams.map((s) => [s.id, s])), [streams]);
  const catName = useMemo(() => new Map((cats.data ?? []).map((c) => [c.id, c.name])), [cats.data]);

  const catItems = useMemo<CatItem[]>(() => {
    const counts = new Map<string, number>();
    let favCount = 0;
    for (const s of streams) {
      counts.set(s.cat, (counts.get(s.cat) ?? 0) + 1);
      if (favs.has(s.id)) favCount++;
    }
    return [
      { id: ALL, label: translate('Toutes les chaînes', 'All channels'), count: streams.length, icon: 'list' },
      { id: FAV, label: translate('Favoris', 'Favorites'), count: favCount, icon: 'star' },
      ...(cats.data ?? [])
        .filter((c) => counts.get(c.id))
        .map((c) => ({ id: c.id, label: c.name, count: counts.get(c.id) })),
    ];
  }, [streams, cats.data, favs]);

  const list = useMemo(() => {
    if (dq) {
      const m = matcher(dq);
      return streams.filter((_, i) => m(index[i]));
    }
    if (catId === ALL) return streams;
    if (catId === FAV) return streams.filter((s) => favs.has(s.id));
    return streams.filter((s) => s.cat === catId);
  }, [streams, index, dq, catId, favs]);

  const selIndex = list.findIndex((s) => s.id === selId);
  const playing = playId != null ? byId.get(playId) : undefined;

  const selection = useRef(0);
  useEffect(() => () => { selection.current++; }, []);
  const play = async (s: LiveStream, from = list) => {
    setSelId(s.id);
    if (!isNative) return setPlayId(s.id);
    if (api instanceof Portal) {
      const ticket = ++selection.current;
      try {
        await api.prepare(s.id);
        if (ticket !== selection.current) return;
        // Older TV APKs cannot request fresh links when changing channels.
        if (!bridge?.channelLink) from = [s];
      } catch (error) {
        if (ticket === selection.current) toast((error as Error).message, 'alert');
        return;
      }
    }
    setLastId(String(s.id));
    playLiveNative(api, s, from, (id) => catName.get(id), (last) => {
      setSelId(last.id);
      setLastId(String(last.id));
      window.setTimeout(() => document.querySelector<HTMLElement>(`[data-ch="${last.id}"]`)?.focus(), 80);
    });
  };

  // Channel or search asked by voice from the phone.
  useRequest('live', !!all.data, (r) => {
    setQ(r.query ?? '');
    if (r.query) return focusSoon('.channel');
    const s = byId.get(r.id!);
    if (!s) return;
    setCatId(s.cat);
    play(s, streams.filter((x) => x.cat === s.cat));
  });

  useEffect(() => {
    if (playId == null) return;
    setLastId(String(playId));
    addRecent(accId, playId);
  }, [playId, setLastId, accId]);

  // Zapping: while a channel plays, moving the selection switches channel
  // after a short pause so that holding an arrow key does not flood the server.
  useEffect(() => {
    if (playId == null || selId == null || selId === playId) return;
    const t = window.setTimeout(() => setPlayId(selId), 380);
    return () => window.clearTimeout(t);
  }, [selId, playId]);

  const step = (d: number) => {
    if (!list.length) return;
    const from = selIndex < 0 ? (d > 0 ? -1 : list.length) : selIndex;
    const i = Math.max(0, Math.min(list.length - 1, from + d));
    setSelId(list[i].id);
  };
  const zap = (d: number) => {
    const from = list.findIndex((s) => s.id === playId);
    const s = list[Math.max(0, Math.min(list.length - 1, (from < 0 ? 0 : from) + d))];
    if (s) play(s);
  };

  useEffect(() => {
    if (isTv) return; // the remote moves the focus instead (lib/tv.ts)
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
      const d = { ArrowDown: 1, ArrowUp: -1, PageDown: 10, PageUp: -10 }[e.key];
      if (d) {
        e.preventDefault();
        step(d);
      } else if (e.key === 'Enter' && selId != null) {
        e.preventDefault();
        setPlayId(selId);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const portal = api instanceof Portal ? api : undefined;
  const link = useAsync(async () => {
    if (!portal || !playing || isNative) return;
    return { id: playing.id, url: await portal.prepare(playing.id) };
  }, [portal, playing]);
  const sources = useMemo(() => {
    if (!playing) return [];
    if (portal) return link.data?.id === playing.id ? [link.data.url] : [];
    return liveUrls(api, playing.id);
  }, [api, playing, settings.liveFormat, link.data, portal]);
  const selected = selId != null ? byId.get(selId) : undefined;

  const heading = dq ? translate(`Résultats pour « ${dq} »`, "Results for “{0}”", dq) : (catItems.find((c) => c.id === catId)?.label ?? translate('Chaînes', 'Channels'));
  const loading = all.loading || cats.loading;

  return (
    <div className="live">
      <CategoryPanel
        title={translate("Direct", 'Live TV')}
        items={catItems}
        active={dq ? '' : catId}
        loading={loading}
        onSelect={(id) => {
          setQ('');
          setCatId(id);
        }}
      />

      <section className="channels">
        <div className="panel-top">
          <SearchBox value={q} onChange={setQ} placeholder={translate("Rechercher une chaîne", 'Search channels')} onEnter={() => list[0] && setSelId(list[0].id)} />
          <div className="list-meta">
            <span className="truncate">{heading}</span>
            <span>{list.length.toLocaleString(locale)}</span>
          </div>
        </div>
        {all.error ? (
          <ErrorState message={all.error} onRetry={all.reload} />
        ) : loading ? (
          <div className="skel-list">
            {Array.from({ length: 14 }, (_, i) => (
              <div key={i} className="skel skel-row" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <Empty
            icon={catId === FAV && !dq ? 'star' : 'search'}
            title={catId === FAV && !dq ? translate('Aucun favori', 'No favorites') : translate('Aucune chaîne', 'No channels')}
            text={catId === FAV && !dq ? translate('Cliquez sur l’étoile d’une chaîne pour la retrouver ici.', 'Select the star on a channel to add it here.') : undefined}
          />
        ) : (
          <VirtualGrid
            key={dq + '|' + catId}
            className="channel-scroll"
            items={list}
            getKey={(s) => s.id}
            columns={1}
            rowHeight={58}
            gap={2}
            padding={6}
            activeIndex={selIndex}
            render={(s) => (
              <div
                className={`channel ${s.id === selId ? 'sel' : ''} ${s.id === playId ? 'playing' : ''}`}
                onClick={() => play(s)}
                onFocus={() => isTv && setSelId(s.id)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), play(s))}
                tabIndex={isTv ? 0 : -1}
                data-ch={s.id}
                role="button"
                aria-label={s.name}
              >
                <span className="ch-num">{s.num || ''}</span>
                <Img src={s.icon} alt={s.name} className="ch-logo" fit="contain" />
                <span className="ch-text">
                  <span className="ch-name">{pretty(s.name)}</span>
                  {dq && <span className="ch-cat">{catName.get(s.cat)}</span>}
                </span>
                {s.id === playId && <span className="eq" aria-label={translate("En lecture", 'Now playing')}><i /><i /><i /></span>}
                <FavButton on={favs.has(s.id)} onToggle={() => favs.toggle(s.id)} />
              </div>
            )}
          />
        )}
      </section>

      {isNative ? (
        <NativeStage api={api} channel={selected} favs={favs} onPlay={play} />
      ) : (
      <section className="stage">
        <div className="stage-player">
          {playing && portal && link.error ? (
            <ErrorState message={link.error} onRetry={link.reload} />
          ) : playing && !sources.length ? (
            <div className="stage-empty" role="status">{translate('Chargement…', 'Loading…')}</div>
          ) : playing ? (
            <Player
              sources={sources}
              hlsStream={playing.hls}
              live
              title={playing.name}
              subtitle={catName.get(playing.cat)}
              onPrev={() => zap(-1)}
              onNext={() => zap(1)}
            />
          ) : (
            <div className="stage-empty">
              <Icon name="tv" size={30} />
              <p>{translate('Choisissez une chaîne pour lancer la lecture', 'Choose a channel to start watching')}</p>
              <span className="hint">
                <kbd>↑</kbd> <kbd>↓</kbd> {translate('choisir,', 'select,')} <kbd>{translate('Entrée', 'Enter')}</kbd> {translate('lire,', 'play,')} <kbd>F</kbd> {translate('plein écran', 'full screen')}
              </span>
            </div>
          )}
        </div>
        {playing && (
          <div className="now">
            <div className="now-head">
              <Img src={playing.icon} alt={playing.name} className="now-logo" fit="contain" />
              <div className="now-titles">
                <h2>{pretty(playing.name)}</h2>
                <span>{catName.get(playing.cat)}</span>
              </div>
              <FavButton on={favs.has(playing.id)} onToggle={() => favs.toggle(playing.id)} className="lg" />
            </div>
            <Epg api={api} id={playing.id} />
          </div>
        )}
      </section>
      )}
    </div>
  );
}

/** Android: playback is full screen, the right column previews the focused channel. */
function NativeStage({
  api,
  channel,
  favs,
  onPlay,
}: {
  api: Xtream;
  channel?: LiveStream;
  favs: { has(id: number): boolean; toggle(id: number): void };
  onPlay: (s: LiveStream) => void;
}) {
  if (!channel)
    return (
      <section className="stage">
        <div className="stage-empty">
          <Icon name="tv" size={30} />
        </div>
      </section>
    );
  return (
    <section className="stage">
      <div className="now">
        <div className="now-head">
          <Img src={channel.icon} alt={channel.name} className="now-logo" fit="contain" />
          <div className="now-titles">
            <h2>{pretty(channel.name)}</h2>
          </div>
        </div>
        <div className="now-actions">
          <button className="btn primary" onClick={() => onPlay(channel)}>
            <Icon name="play" size={18} /> {translate('Regarder', 'Watch')}
          </button>
          <FavButton on={favs.has(channel.id)} onToggle={() => favs.toggle(channel.id)} className="lg" />
        </div>
        <Epg api={api} id={channel.id} />
      </div>
    </section>
  );
}

function Epg({ api, id }: { api: Xtream; id: number }) {
  const [items, setItems] = useState<EpgItem[] | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    let alive = true;
    setItems(null);
    const load = () =>
      api.epg(id).then(
        (x) => alive && setItems(x),
        () => alive && setItems([]),
      );
    const t = window.setTimeout(load, 250);
    const iv = window.setInterval(load, 5 * 60e3);
    return () => {
      alive = false;
      window.clearTimeout(t);
      window.clearInterval(iv);
    };
  }, [api, id]);

  useEffect(() => {
    const iv = window.setInterval(() => setNow(Date.now()), 20e3);
    return () => window.clearInterval(iv);
  }, []);

  if (items == null)
    return (
      <div className="epg">
        <div className="skel skel-epg" />
        <div className="skel skel-epg short" />
      </div>
    );
  if (!items.length) return null;

  const cur = items.find((e) => e.start <= now && e.end > now);
  const upcoming = items.filter((e) => e.start > now).slice(0, 3);
  const pct = cur ? ((now - cur.start) / (cur.end - cur.start)) * 100 : 0;

  return (
    <div className="epg">
      {cur && (
        <div className="epg-now">
          <h3>{cur.title}</h3>
          <div className="progress">
            <div style={{ width: `${pct}%` }} />
          </div>
          <span className="epg-time">{translate('encore ', '')}{Math.max(1, Math.round((cur.end - now) / 60000))}{translate(' min', ' min left')}</span>
          {cur.desc && <p>{cur.desc}</p>}
        </div>
      )}
      {upcoming.length > 0 && (
        <ul className="epg-next">
          {upcoming.map((e) => (
            <li key={e.start}>
              <span className="epg-time">{clock(e.start)}</span>
              <span className="truncate">{e.title}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
