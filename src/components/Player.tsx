import { translate } from '../lib/i18n';
import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { FragmentLoaderContext, HlsConfig, LoaderCallbacks, LoaderConfiguration, LoaderContext } from 'hls.js';
import type Mpegts from 'mpegts.js';
import { proxied } from '../lib/xtream';
import { fmtTime, isTyping } from '../lib/hooks';
import { liveLoader } from '../lib/liveLoader';
import { PACKET, PTS_WRAP, TsFilter, type TsTracks } from '../lib/ts';
import { pickAudio, pickSub, rememberAudio, rememberSub, type Track } from '../lib/tracks';
import { Icon, Mark } from './Icon';
import { cueSource, pictureSource, Subtitles, type SubSource } from './Subtitles';
import { TrackMenu } from './TrackMenu';

export interface PlayerProps {
  /** Upstream URLs, tried in order: the next one is a fallback. */
  sources: string[];
  live?: boolean;
  hlsStream?: boolean;
  title?: string;
  subtitle?: string;
  startAt?: number;
  onProgress?: (pos: number, dur: number) => void;
  onEnded?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onClose?: () => void;
  /** Handle Space/F/M/arrows globally (false when another player owns the keyboard). */
  keyboard?: boolean;
}

type Status = 'loading' | 'ready' | 'error';
interface Engine {
  destroy(): void;
}

const NO_TRACKS = { audio: [] as Track[], subs: [] as Track[], audioId: '', subId: '' };

// Seconds of reserve asked for after a freeze. Shared by all channels: on a bad
// evening the next one starts with more, and it shrinks again when all is well.
let reserve = 2;
let stalledAt = 0;

/** Languages and subtitles of a film, read by the relay before it plays. */
async function filmTracks(url: string): Promise<{ audio: Track[]; subs: Track[] }> {
  const ac = new AbortController();
  const timer = window.setTimeout(() => ac.abort(), 6000);
  try {
    const r = await fetch(`/proxy/info?${new URLSearchParams({ url })}`, { signal: ac.signal });
    const { audio, subs } = (await r.json()) as Record<'audio' | 'subs', (Track & { codec: string })[]>;
    const v = document.createElement('video');
    const heard = (c: string) =>
      /AC-?3|ec-3/i.test(c) ? !!v.canPlayType(`audio/mp4; codecs="${/E-?AC|ec-3/i.test(c) ? 'ec-3' : 'ac-3'}"`) : !/DTS|TRUEHD|MLP/i.test(c);
    return { audio: audio.map((t) => ({ ...t, playable: heard(t.codec) })), subs: subs.map((t) => ({ ...t, playable: true })) };
  } catch {
    return { audio: [], subs: [] };
  } finally {
    window.clearTimeout(timer);
  }
}

const VOL_KEY = 'lumen.volume';
const savedVol = () => {
  try {
    const v = JSON.parse(localStorage.getItem(VOL_KEY) || 'null');
    return v && typeof v.volume === 'number' ? (v as { volume: number; muted: boolean }) : { volume: 1, muted: false };
  } catch {
    return { volume: 1, muted: false };
  }
};

function mediaErrorText(err: MediaError | null) {
  switch (err?.code) {
    case 2:
      return translate('Erreur réseau pendant la lecture', 'Network error during playback');
    case 3:
      return translate('Le navigateur ne sait pas décoder ce flux (codec non supporté)', 'Your browser can’t decode this stream (unsupported codec)');
    case 4:
      return translate('Format non supporté ou flux indisponible', 'Unsupported format or stream unavailable');
    default:
      return translate('Lecture impossible', 'Playback failed');
  }
}

export function Player({
  sources,
  live,
  hlsStream,
  title,
  subtitle,
  startAt,
  onProgress,
  onEnded,
  onPrev,
  onNext,
  onClose,
  keyboard = true,
}: PlayerProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const engineRef = useRef<Engine | null>(null);
  const hideTimer = useRef<number>(0);
  const cb = useRef({ onProgress, onEnded });
  cb.current = { onProgress, onEnded };

  const [status, setStatus] = useState<Status>('loading');
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState('');
  const [paused, setPaused] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [vol, setVol] = useState(savedVol);
  const [ui, setUi] = useState(true);
  const [fs, setFs] = useState(false);
  const [scrub, setScrub] = useState<number | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [info, setInfo] = useState('');

  const [holding, setHolding] = useState(false);
  const [tracks, setTracks] = useState(NO_TRACKS);
  const [subs, setSubs] = useState<SubSource | null>(null);
  const [menu, setMenu] = useState(false);
  /** Chosen for this film or channel, even when two tracks share a language. */
  const wanted = useRef<{ audio?: string; sub?: string }>({});
  const control = useRef<{ restart(): void; showSub(id: string): void }>({ restart() {}, showSub() {} });

  const srcKey = sources.join('\n');

  // ---- source loading, fallback and reconnection -------------------------
  useEffect(() => {
    const video = videoRef.current!;
    let cancelled = false;
    let idx = 0;
    let retries = 0;
    let retryTimer = 0;
    let gen = 0;
    let failedGen = -1;
    let lastProgress = Date.now();
    let lastTime = -1;
    let played = false;
    let position = startAt ?? 0;
    let steadySince = 0;
    let startedAt = Date.now();
    let hold = 0;
    let holdSince = 0;
    wanted.current = {};

    setStatus('loading');
    setWaiting(true);
    setError('');
    setTime(0);
    setDur(0);
    setBuffered(0);
    setMenu(false);

    const teardown = () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
      release();
      setSubs(null);
    };

    // `final`: the server answered with an error (404, 403…): retrying the
    // same URL is pointless, go straight to the fallback format.
    const fail = (msg: string, final = false) => {
      if (cancelled || failedGen === gen) return;
      failedGen = gen;
      const again = (ms: number, text: string) => {
        setInfo(text);
        retryTimer = window.setTimeout(() => !cancelled && start(), ms);
      };
      if (played && (live ? Date.now() - lastProgress < 120000 : retries < 5)) {
        // It worked a moment ago: a busy server often refuses for a few seconds. Insist.
        if (++retries % 3 === 0) idx = (idx + 1) % sources.length;
        again(Math.min(500 * 2 ** (retries - 1), 8000), translate('Reconnexion…', 'Reconnecting…'));
      } else if (!final && retries < (live ? 2 : 1)) {
        again(600 * ++retries, translate('Reconnexion…', 'Reconnecting…'));
      } else if (!played && idx < sources.length - 1) {
        idx++;
        retries = 0;
        again(0, translate('Format alternatif…', 'Trying another format…'));
      } else {
        teardown();
        setStatus('error');
        setError(msg);
      }
    };

    const tryPlay = () => {
      video.play().catch((e: DOMException) => {
        if (e.name === 'NotAllowedError' && !video.muted) {
          video.muted = true;
          video.play().catch(() => {});
        }
      });
    };

    // ---- reserve: rather one short wait than a string of freezes ----
    const wait = (seconds: number) => {
      hold = seconds;
      holdSince = Date.now();
      video.playbackRate = 0;
      setHolding(true);
    };
    const release = () => {
      hold = 0;
      video.playbackRate = 1;
      setHolding(false);
    };
    const onWaiting = () => {
      if (!live || !played || hold || video.seeking || !engineRef.current) return;
      stalledAt = Date.now();
      reserve = Math.min(reserve * 2, 12);
      wait(reserve);
    };

    const start = async () => {
      window.clearTimeout(retryTimer);
      // On reconnect, a VOD resumes where it stopped.
      const from = live ? 0 : position;
      teardown();
      const myGen = ++gen;
      const stale = () => cancelled || myGen !== gen;
      if (!played) lastProgress = Date.now();
      startedAt = Date.now();
      setWaiting(true);
      setTracks(NO_TRACKS);
      const raw = sources[idx];
      const url = new URL(proxied(raw), location.href).href;
      const path = raw.split('?')[0].toLowerCase();

      const list = (audio: Track[], subs: Track[], audioId: string) => {
        if (stale()) return;
        const sub = wanted.current.sub ?? pickSub(subs);
        setTracks({ audio, subs, audioId, subId: sub });
        control.current.showSub(sub);
      };
      const pick = (audio: Track[]) => wanted.current.audio ?? pickAudio(audio);
      control.current = { restart: () => void start(), showSub: () => {} };

      /** Tracks inside the MPEG-TS stream itself, with or without HLS around it. */
      let pictures: ReturnType<typeof pictureSource> | null = null;
      let subPid = '';
      const tsOptions = {
        pick,
        onTracks: (t: TsTracks) => list(t.audio, t.subs, pick(t.audio) ?? t.audio[0]?.id ?? ''),
      };
      // Kept for every language: the reserve already holds what will be shown next.
      const received = new Map<string, [() => number | null, Uint8Array][]>();
      const onPicture = (pid: string, time: () => number | null, data: Uint8Array) => {
        const all = received.get(pid) ?? [];
        received.set(pid, [...all.slice(-150), [time, data]]);
        if (pid === subPid) pictures?.push(time, data);
      };
      const showPictures = (id: string) => {
        subPid = id;
        pictures = id ? pictureSource() : null;
        for (const [time, data] of received.get(id) ?? []) pictures?.push(time, data);
        setSubs(pictures);
      };

      try {
        if (hlsStream || /\.m3u8?$/.test(path)) {
          const { default: Hls } = await import('hls.js');
          if (stale()) return;
          if (!Hls.isSupported()) {
            video.src = url;
          } else {
            // Start of the stream's clock in the player, per discontinuity.
            const zero = new Map<number, number>();
            let own = false; // languages listed by the playlist itself
            const seen = { key: '' };
            const Loader = Hls.DefaultConfig.loader;
            class FragLoader extends Loader {
              load(context: LoaderContext, config: LoaderConfiguration, callbacks: LoaderCallbacks<LoaderContext>) {
                const cc = (context as FragmentLoaderContext).frag?.cc ?? 0;
                const done = callbacks.onSuccess;
                callbacks.onSuccess = (response, ...rest) => {
                  const data = response.data instanceof ArrayBuffer ? new Uint8Array(response.data) : null;
                  if (data && !own && data[0] === 0x47 && data[PACKET] === 0x47) {
                    const filter = new TsFilter({
                      pick,
                      onTracks: (t) => {
                        const key = JSON.stringify(t);
                        if (key !== seen.key) tsOptions.onTracks(t);
                        seen.key = key;
                      },
                      onSub: (pid, pts, bytes) => {
                        const near = () => {
                          const z = zero.get(cc);
                          if (z == null) return null;
                          const t = pts - z;
                          return t - Math.round((t - video.currentTime) / PTS_WRAP) * PTS_WRAP;
                        };
                        onPicture(pid, near, bytes);
                      },
                    });
                    response.data = filter.push(data).slice().buffer;
                    filter.flush();
                  }
                  done(response, ...rest);
                };
                super.load(context, config, callbacks);
              }
            }
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              startPosition: from && !live ? from : -1,
              backBufferLength: live ? 20 : 60,
              maxBufferLength: live ? 40 : 60,
              maxMaxBufferLength: 120,
              liveSyncDurationCount: 3,
              liveMaxLatencyDurationCount: 12,
              fLoader: FragLoader as unknown as HlsConfig['fLoader'],
              manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 15000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 800, maxRetryDelayMs: 4000 } } },
              fragLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 30000, timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 6, retryDelayMs: 500, maxRetryDelayMs: 4000 } } },
            });
            const listOwn = () => {
              const as = (t: { lang?: string; name: string }, i: number): Track => ({ id: String(i), lang: t.lang ?? '', title: t.name, playable: true });
              const audio = hls.audioTracks.map(as);
              if (audio.length < 2 && !hls.subtitleTracks.length) return;
              own = true;
              control.current.showSub = (id) => {
                hls.subtitleDisplay = !!id;
                hls.subtitleTrack = id ? Number(id) : -1;
              };
              const id = audio.length > 1 ? (pick(audio) ?? '0') : '';
              if (id) hls.audioTrack = Number(id);
              list(audio, hls.subtitleTracks.map(as), id);
            };
            hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, listOwn);
            hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, listOwn);
            hls.on(Hls.Events.INIT_PTS_FOUND, (_e, d) => zero.set(d.frag.cc, d.initPTS / d.timescale));
            control.current.showSub = showPictures;
            let recovered = false;
            hls.on(Hls.Events.ERROR, (_e, d) => {
              if (!d.fatal) return;
              if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
                recovered = true;
                hls.recoverMediaError();
                return;
              }
              const code = (d.response as { code?: number } | undefined)?.code ?? 0;
              fail(d.type === Hls.ErrorTypes.NETWORK_ERROR ? translate('Flux injoignable', 'Can’t reach the stream') : translate(`Erreur HLS (${d.details})`, "HLS error ({0})", d.details), code >= 400 && code < 500);
            });
            hls.loadSource(url);
            hls.attachMedia(video);
            engineRef.current = { destroy: () => hls.destroy() };
          }
        } else if (path.endsWith('.ts') || (live && !/\.(mp4|webm|ogg|mp3|aac)$/.test(path))) {
          const { default: mpegts } = await import('mpegts.js');
          if (stale()) return;
          if (!mpegts.isSupported()) {
            video.src = url;
          } else {
            const filter = new TsFilter(tsOptions);
            const onState = (lost: boolean) => !stale() && setInfo(lost ? translate('Reconnexion…', 'Reconnecting…') : '');
            const p = mpegts.createPlayer(
              { type: 'mpegts', isLive: true, url },
              {
                enableWorker: false,
                enableStashBuffer: true,
                stashInitialSize: 512 * 1024,
                lazyLoad: false,
                // Far behind (long pause): back near the edge, with a reserve.
                liveBufferLatencyChasing: true,
                liveBufferLatencyMaxLatency: 90,
                liveBufferLatencyMinRemain: 20,
                autoCleanupSourceBuffer: true,
                autoCleanupMaxBackwardDuration: 30,
                autoCleanupMinBackwardDuration: 15,
                fixAudioTimestampGap: true,
                // A replay has an end and cannot be joined: only a channel is reconnected this way.
                ...(live && { customLoader: liveLoader(mpegts, { filter, onState, reserve: ahead }) as unknown as Mpegts.CustomLoaderConstructor }),
              },
            );
            p.on(mpegts.Events.PES_PRIVATE_DATA_ARRIVED, (d: { pid: number; pts?: number; data: Uint8Array }) => {
              if (d.pts == null) return;
              const t = d.pts / 1000;
              onPicture(String(d.pid), () => t, d.data);
            });
            control.current.showSub = showPictures;
            p.on(mpegts.Events.ERROR, (type: string, detail: string, info?: { code?: number }) => {
              const code = info?.code ?? 0;
              fail(type === 'NetworkError' ? translate('Flux injoignable', 'Can’t reach the stream') : translate(`Erreur de flux (${detail || type})`, "Stream error ({0})", detail || type), code >= 400 && code < 500);
            });
            p.attachMediaElement(video);
            p.load();
            engineRef.current = {
              destroy: () => {
                try {
                  p.pause();
                  p.unload();
                  p.detachMediaElement();
                  p.destroy();
                } catch {
                  /* already gone */
                }
              },
            };
          }
        } else {
          const found = await filmTracks(raw);
          if (stale()) return;
          const id = pick(found.audio);
          control.current.showSub = (sub) => setSubs(sub ? cueSource(`/proxy/cues?${new URLSearchParams({ url: raw, sub })}`) : null);
          list(found.audio, found.subs, id ?? '');
          video.src = id ? `${url}&audio=${id}` : url;
          if (from) video.addEventListener('loadedmetadata', () => (video.currentTime = from), { once: true });
        }
        if (live && engineRef.current) wait(reserve > 2 ? Math.min(reserve, 4) : 1);
        tryPlay();
      } catch (e) {
        fail(String((e as Error)?.message || e));
      }
    };

    const onError = () => {
      // MSE engines report their own errors; this covers native playback.
      if (!engineRef.current && video.getAttribute('src')) fail(mediaErrorText(video.error));
    };
    const onTime = () => {
      if (video.currentTime === lastTime) return;
      lastTime = video.currentTime;
      // The clock moves to 0 or to the starting point before anything is played.
      if (video.readyState < 3 || video.seeking) return;
      const now = Date.now();
      if (now - lastProgress > 3000) steadySince = now;
      lastProgress = now;
      played = true;
      position = lastTime;
      if (retries && now - Math.max(steadySince, startedAt) > 10000) retries = 0;
    };
    const onPlaying = () => {
      setStatus('ready');
      setInfo('');
    };
    // A channel has no end: the provider stopped sending.
    const onEnd = () => live && fail(translate('La chaîne s’est interrompue', 'Channel interrupted'));
    const onOnline = () => setStatus((s) => (s === 'error' ? (setAttempt((n) => n + 1), 'loading') : s));

    const ahead = () => {
      const { buffered: b, currentTime: t } = video;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && t < b.end(i)) return b.end(i) - t;
      return 0;
    };
    const reserveTimer = live
      ? window.setInterval(() => {
          if (hold) {
            const waited = Date.now() - holdSince;
            // A channel arriving in dribbles: starts anyway, with what there is.
            if (ahead() >= hold || (waited > hold * 1000 + 1500 && ahead() > 0.5)) release();
          } else if (reserve > 2 && Date.now() - stalledAt > 600000) {
            reserve /= 2;
            stalledAt = Date.now();
          }
          // While waiting, what is left before the hole is too short to ever start again.
          if (video.paused || video.seeking || ahead() > (hold ? 0.5 : 0.1)) return;
          // A hole in the stream: jumps over it.
          const { buffered: b, currentTime: t } = video;
          for (let i = 0; i < b.length; i++) if (b.start(i) > t && b.start(i) - t < 10 && b.end(i) - b.start(i) > 0.5) return void (video.currentTime = b.start(i) + 0.05);
        }, 150)
      : 0;

    // Watchdog: last resort when nothing above noticed. The live loader reconnects by itself first.
    const watchdog = window.setInterval(() => {
      if (video.paused || video.seeking || Date.now() - startedAt < 10000) return;
      const hls = hlsStream || sources[idx].includes('.m3u8');
      const limit = !live ? 25000 : hls ? 20000 : 30000;
      if (Date.now() - Math.max(lastProgress, startedAt) > limit) fail(translate('Le flux ne répond plus', 'Stream stopped responding'));
    }, 2000);

    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('ended', onEnd);
    window.addEventListener('online', onOnline);
    start();

    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.clearInterval(watchdog);
      window.clearInterval(reserveTimer);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('ended', onEnd);
      window.removeEventListener('online', onOnline);
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcKey, attempt]);

  const chooseAudio = (t: Track) => {
    setMenu(false);
    if (t.id === tracks.audioId) return;
    rememberAudio(t);
    wanted.current.audio = t.id;
    control.current.restart();
  };
  const chooseSub = (t?: Track) => {
    setMenu(false);
    rememberSub(t);
    wanted.current.sub = t?.id ?? '';
    setTracks((x) => ({ ...x, subId: t?.id ?? '' }));
    control.current.showSub(t?.id ?? '');
  };

  // ---- media element state -> UI ----------------------------------------
  useEffect(() => {
    const v = videoRef.current!;
    v.volume = vol.volume;
    v.muted = vol.muted;
    let lastReport = 0;
    let last: [number, number] | null = null;
    const handlers: Record<string, () => void> = {
      play: () => setPaused(false),
      pause: () => setPaused(true),
      waiting: () => setWaiting(true),
      playing: () => setWaiting(false),
      canplay: () => setWaiting(false),
      timeupdate: () => {
        setTime(v.currentTime);
        if (v.currentTime > 0 && isFinite(v.duration)) last = [v.currentTime, v.duration];
        if (Date.now() - lastReport > 5000 && v.duration && isFinite(v.duration)) {
          lastReport = Date.now();
          cb.current.onProgress?.(v.currentTime, v.duration);
        }
      },
      emptied: () => (last = null),
      durationchange: () => setDur(isFinite(v.duration) ? v.duration : 0),
      progress: () => v.buffered.length && setBuffered(v.buffered.end(v.buffered.length - 1)),
      volumechange: () => {
        const next = { volume: v.volume, muted: v.muted };
        setVol(next);
        localStorage.setItem(VOL_KEY, JSON.stringify(next));
      },
      ended: () => {
        if (v.duration && isFinite(v.duration)) cb.current.onProgress?.(v.duration, v.duration);
        cb.current.onEnded?.();
      },
    };
    for (const [k, fn] of Object.entries(handlers)) v.addEventListener(k, fn);
    const onFs = () => setFs(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      // Save position when leaving a VOD (the element may already be reset).
      if (last) cb.current.onProgress?.(last[0], last[1]);
      for (const [k, fn] of Object.entries(handlers)) v.removeEventListener(k, fn);
      document.removeEventListener('fullscreenchange', onFs);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- controls ---------------------------------------------------------
  const menuRef = useRef(menu);
  menuRef.current = menu;
  const poke = useCallback(() => {
    setUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!videoRef.current?.paused && !menuRef.current) setUi(false);
    }, 2800);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  useEffect(() => {
    if (paused) setUi(true);
    else poke();
  }, [paused, poke]);

  const toggle = () => {
    const v = videoRef.current!;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  };
  const seekBy = (d: number) => {
    const v = videoRef.current!;
    if (!live && v.duration) v.currentTime = Math.max(0, Math.min(v.duration - 1, v.currentTime + d));
  };
  const setVolume = (x: number) => {
    const v = videoRef.current!;
    v.volume = Math.max(0, Math.min(1, x));
    v.muted = v.volume === 0;
  };
  const toggleMute = () => {
    const v = videoRef.current!;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.5;
  };
  const toggleFs = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else wrapRef.current?.requestFullscreen().catch(() => {});
  };
  const pip = () => {
    const v = videoRef.current!;
    if (document.pictureInPictureElement) document.exitPictureInPicture();
    else v.requestPictureInPicture?.().catch(() => {});
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'k') toggle();
    else if (k === 'f') toggleFs();
    else if (k === 'm') toggleMute();
    else if (k === 'arrowleft' && !live) seekBy(-10);
    else if (k === 'arrowright' && !live) seekBy(10);
    else if (k === 'arrowup' && !live) setVolume(vol.volume + 0.1);
    else if (k === 'arrowdown' && !live) setVolume(vol.volume - 0.1);
    else if (k === 'l' && hasTracks) setMenu((m) => !m);
    else if (k === 'n' && onNext) onNext();
    else if (k === 'p' && onPrev) onPrev();
    else if (k === 'escape' && onClose && !document.fullscreenElement) onClose();
    else return;
    e.preventDefault();
    poke();
  };
  useEffect(() => {
    if (!keyboard) return;
    const h = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [keyboard]);

  // seek bar
  const barRef = useRef<HTMLDivElement>(null);
  const ratioAt = (e: RPointerEvent) => {
    const r = barRef.current!.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
  };
  const onBarDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (!dur) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setScrub(ratioAt(e) * dur);
  };
  const onBarMove = (e: RPointerEvent<HTMLDivElement>) => scrub != null && setScrub(ratioAt(e) * dur);
  const onBarUp = (e: RPointerEvent<HTMLDivElement>) => {
    if (scrub == null) return;
    videoRef.current!.currentTime = ratioAt(e) * dur;
    setScrub(null);
  };

  const shownTime = scrub ?? time;
  const pct = dur ? (shownTime / dur) * 100 : 0;
  const bufPct = dur ? (buffered / dur) * 100 : 0;
  const volIcon = vol.muted || vol.volume === 0 ? 'mute' : vol.volume < 0.5 ? 'volumeLow' : 'volume';
  const busy = status === 'loading' || (status === 'ready' && (waiting || holding) && !paused);
  const hasTracks = tracks.audio.length > 1 || tracks.subs.length > 0;

  return (
    <div
      ref={wrapRef}
      className={`player ${ui || status !== 'ready' ? 'ui' : ''} ${fs ? 'fs' : ''}`}
      onMouseMove={poke}
      onMouseLeave={() => !paused && !menu && setUi(false)}
    >
      <video ref={videoRef} playsInline onClick={toggle} onDoubleClick={toggleFs} />
      <Subtitles video={videoRef} source={subs} raised={ui} />

      {busy && (
        <div className="player-center">
          <Mark size={84} loading label={translate("Chargement", 'Loading')} />
          {info && <span className="player-info">{info}</span>}
        </div>
      )}

      {status === 'error' && (
        <div className="player-center player-error">
          <Icon name="alert" size={30} />
          <p>{error}</p>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <Icon name="refresh" size={16} /> {translate('Réessayer', 'Retry')}
          </button>
        </div>
      )}

      {paused && status === 'ready' && !busy && (
        <button className="player-bigplay" onClick={toggle} aria-label={translate("Lecture", 'Play')}>
          <Icon name="play" size={34} />
        </button>
      )}

      <div className="player-top">
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label={translate("Retour", 'Back')}>
            <Icon name="back" size={22} />
          </button>
        )}
        <div className="player-titles">
          {title && <div className="player-title">{title}</div>}
          {subtitle && <div className="player-sub">{subtitle}</div>}
        </div>
      </div>

      {menu && <TrackMenu {...tracks} onAudio={chooseAudio} onSub={chooseSub} onClose={() => setMenu(false)} />}

      <div className="player-bottom">
        {!live && (
          <div
            ref={barRef}
            className={`seek ${scrub != null ? 'drag' : ''}`}
            onPointerDown={onBarDown}
            onPointerMove={onBarMove}
            onPointerUp={onBarUp}
          >
            <div className="seek-track">
              <div className="seek-buf" style={{ width: `${bufPct}%` }} />
              <div className="seek-fill" style={{ width: `${pct}%` }} />
            </div>
            <div className="seek-thumb" style={{ left: `${pct}%` }} />
          </div>
        )}
        <div className="player-bar">
          {onPrev && (
            <button className="icon-btn" onClick={onPrev} title={translate("Précédent (P)", 'Previous (P)')}>
              <Icon name="skipPrev" size={18} filled />
            </button>
          )}
          <button className="icon-btn play-btn" onClick={toggle} title={translate("Lecture/Pause (Espace)", 'Play/Pause (Space)')}>
            <Icon name={paused ? 'play' : 'pause'} size={22} />
          </button>
          {onNext && (
            <button className="icon-btn" onClick={onNext} title={translate("Suivant (N)", 'Next (N)')}>
              <Icon name="skipNext" size={18} filled />
            </button>
          )}
          {!live && (
            <>
              <button className="icon-btn" onClick={() => seekBy(-10)} title="-10 s (←)">
                <Icon name="rewind" size={19} />
              </button>
              <button className="icon-btn" onClick={() => seekBy(30)} title="+30 s">
                <Icon name="forward" size={19} />
              </button>
            </>
          )}
          <div className="vol">
            <button className="icon-btn" onClick={toggleMute} title={translate("Muet (M)", 'Mute (M)')}>
              <Icon name={volIcon} size={20} />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={vol.muted ? 0 : vol.volume}
              onChange={(e) => setVolume(Number(e.target.value))}
              style={{ ['--v' as string]: `${(vol.muted ? 0 : vol.volume) * 100}%` }}
              aria-label={translate("Volume", 'Volume')}
            />
          </div>
          {live ? (
            <span className="live-pill">
              <i /> {translate('EN DIRECT', 'LIVE')}
            </span>
          ) : (
            <span className="time">
              {fmtTime(shownTime)} <em>/ {fmtTime(dur)}</em>
            </span>
          )}
          <div className="grow" />
          {hasTracks && (
            <button className="icon-btn" data-tracks="" onClick={() => setMenu((m) => !m)} aria-haspopup="menu" aria-expanded={menu} title={translate("Langue et sous-titres (L)", 'Audio and subtitles (L)')}>
              <Icon name="subtitles" size={20} />
            </button>
          )}
          {document.pictureInPictureEnabled && (
            <button className="icon-btn" onClick={pip} title={translate("Image dans l’image", 'Picture in picture')}>
              <Icon name="pip" size={19} />
            </button>
          )}
          <button className="icon-btn" onClick={toggleFs} title={translate("Plein écran (F)", 'Full screen (F)')}>
            <Icon name={fs ? 'minimize' : 'maximize'} size={19} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Full-window player used for films and episodes. */
export function PlayerOverlay(props: PlayerProps) {
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);
  return (
    <div className="player-overlay">
      <Player {...props} />
    </div>
  );
}
