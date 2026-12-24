import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { proxied } from '../lib/xtream';
import { fmtTime, isTyping } from '../lib/hooks';
import { Icon, Mark } from './Icon';

export interface PlayerProps {
  /** Upstream URLs, tried in order: the next one is a fallback. */
  sources: string[];
  live?: boolean;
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
      return 'Erreur réseau pendant la lecture';
    case 3:
      return 'Le navigateur ne sait pas décoder ce flux (codec non supporté)';
    case 4:
      return 'Format non supporté ou flux indisponible';
    default:
      return 'Lecture impossible';
  }
}

export function Player({
  sources,
  live,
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

  const srcKey = sources.join('\n');

  // ---- source loading, fallback and reconnection -------------------------
  useEffect(() => {
    const video = videoRef.current!;
    let cancelled = false;
    let idx = 0;
    let retries = 0;
    let gen = 0;
    let failedGen = -1;
    let lastProgress = Date.now();
    let lastTime = -1;

    setStatus('loading');
    setWaiting(true);
    setError('');
    setTime(0);
    setDur(0);
    setBuffered(0);

    const teardown = () => {
      engineRef.current?.destroy();
      engineRef.current = null;
      if (video.getAttribute('src')) {
        video.removeAttribute('src');
        video.load();
      }
    };

    // `final`: the server answered with an error (404, 403…): retrying the
    // same URL is pointless, go straight to the fallback format.
    const fail = (msg: string, final = false) => {
      if (cancelled || failedGen === gen) return;
      failedGen = gen;
      if (!final && retries < (live ? 2 : 1)) {
        retries++;
        setInfo('Reconnexion…');
        window.setTimeout(() => !cancelled && start(), 600 * retries);
      } else if (idx < sources.length - 1) {
        idx++;
        retries = 0;
        setInfo('Format alternatif…');
        start();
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

    const start = async () => {
      // On reconnect, a VOD resumes where it stopped.
      const from = !live && video.currentTime > 1 ? video.currentTime : startAt;
      teardown();
      const myGen = ++gen;
      lastProgress = Date.now();
      setWaiting(true);
      const raw = sources[idx];
      const url = new URL(proxied(raw), location.href).href;
      const path = raw.split('?')[0].toLowerCase();
      try {
        if (path.endsWith('.m3u8')) {
          const { default: Hls } = await import('hls.js');
          if (cancelled || myGen !== gen) return;
          if (!Hls.isSupported()) {
            video.src = url;
          } else {
            const hls = new Hls({
              enableWorker: true,
              lowLatencyMode: false,
              startPosition: from && !live ? from : -1,
              backBufferLength: live ? 20 : 60,
              maxBufferLength: live ? 24 : 60,
              maxMaxBufferLength: 120,
              liveSyncDurationCount: 3,
              liveMaxLatencyDurationCount: 12,
              manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 15000, timeoutRetry: { maxNumRetry: 2, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 2, retryDelayMs: 800, maxRetryDelayMs: 4000 } } },
              fragLoadPolicy: { default: { maxTimeToFirstByteMs: 10000, maxLoadTimeMs: 30000, timeoutRetry: { maxNumRetry: 4, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 6, retryDelayMs: 500, maxRetryDelayMs: 4000 } } },
            });
            let recovered = false;
            hls.on(Hls.Events.ERROR, (_e, d) => {
              if (!d.fatal) return;
              if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !recovered) {
                recovered = true;
                hls.recoverMediaError();
                return;
              }
              const code = (d.response as { code?: number } | undefined)?.code ?? 0;
              fail(d.type === Hls.ErrorTypes.NETWORK_ERROR ? 'Flux injoignable' : `Erreur HLS (${d.details})`, code >= 400 && code < 500);
            });
            hls.loadSource(url);
            hls.attachMedia(video);
            engineRef.current = { destroy: () => hls.destroy() };
          }
        } else if (path.endsWith('.ts')) {
          const { default: mpegts } = await import('mpegts.js');
          if (cancelled || myGen !== gen) return;
          if (!mpegts.isSupported()) {
            video.src = url;
          } else {
            const p = mpegts.createPlayer(
              { type: 'mpegts', isLive: true, url },
              {
                enableWorker: false,
                enableStashBuffer: true,
                stashInitialSize: 512 * 1024,
                lazyLoad: false,
                liveBufferLatencyChasing: false,
                autoCleanupSourceBuffer: true,
                autoCleanupMaxBackwardDuration: 30,
                autoCleanupMinBackwardDuration: 15,
                fixAudioTimestampGap: true,
              },
            );
            p.on(mpegts.Events.ERROR, (type: string, detail: string, info?: { code?: number }) => {
              const code = info?.code ?? 0;
              fail(type === 'NetworkError' ? 'Flux injoignable' : `Erreur de flux (${detail || type})`, code >= 400 && code < 500);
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
          video.src = url;
          if (from) video.addEventListener('loadedmetadata', () => (video.currentTime = from), { once: true });
        }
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
      if (video.currentTime !== lastTime) {
        lastTime = video.currentTime;
        lastProgress = Date.now();
        if (retries && !video.paused) {
          retries = 0;
        }
      }
    };
    const onPlaying = () => {
      setStatus('ready');
      setInfo('');
      lastProgress = Date.now();
    };

    // Watchdog: a live stream that freezes is reloaded; a live stream that
    // drifted far behind (after network hiccups) jumps back near the edge.
    const watchdog = window.setInterval(() => {
      if (video.paused || video.seeking) return;
      if (Date.now() - lastProgress > (live ? 12000 : 25000)) {
        lastProgress = Date.now();
        fail('Le flux ne répond plus');
      }
      if (live && video.buffered.length) {
        const end = video.buffered.end(video.buffered.length - 1);
        if (end - video.currentTime > 20) video.currentTime = end - 3;
      }
    }, 2000);

    video.addEventListener('error', onError);
    video.addEventListener('timeupdate', onTime);
    video.addEventListener('playing', onPlaying);
    start();

    return () => {
      cancelled = true;
      window.clearInterval(watchdog);
      video.removeEventListener('error', onError);
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('playing', onPlaying);
      teardown();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [srcKey, attempt]);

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
  const poke = useCallback(() => {
    setUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => {
      if (!videoRef.current?.paused) setUi(false);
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
  const busy = status === 'loading' || (status === 'ready' && waiting && !paused);

  return (
    <div
      ref={wrapRef}
      className={`player ${ui || status !== 'ready' ? 'ui' : ''} ${fs ? 'fs' : ''}`}
      onMouseMove={poke}
      onMouseLeave={() => !paused && setUi(false)}
    >
      <video ref={videoRef} playsInline onClick={toggle} onDoubleClick={toggleFs} />

      {busy && (
        <div className="player-center">
          <Mark size={84} loading label="Chargement" />
          {info && <span className="player-info">{info}</span>}
        </div>
      )}

      {status === 'error' && (
        <div className="player-center player-error">
          <Icon name="alert" size={30} />
          <p>{error}</p>
          <button className="btn" onClick={() => setAttempt((n) => n + 1)}>
            <Icon name="refresh" size={16} /> Réessayer
          </button>
        </div>
      )}

      {paused && status === 'ready' && !busy && (
        <button className="player-bigplay" onClick={toggle} aria-label="Lecture">
          <Icon name="play" size={34} />
        </button>
      )}

      <div className="player-top">
        {onClose && (
          <button className="icon-btn" onClick={onClose} aria-label="Retour">
            <Icon name="back" size={22} />
          </button>
        )}
        <div className="player-titles">
          {title && <div className="player-title">{title}</div>}
          {subtitle && <div className="player-sub">{subtitle}</div>}
        </div>
      </div>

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
            <button className="icon-btn" onClick={onPrev} title="Précédent (P)">
              <Icon name="skipPrev" size={18} filled />
            </button>
          )}
          <button className="icon-btn play-btn" onClick={toggle} title="Lecture/Pause (Espace)">
            <Icon name={paused ? 'play' : 'pause'} size={22} />
          </button>
          {onNext && (
            <button className="icon-btn" onClick={onNext} title="Suivant (N)">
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
            <button className="icon-btn" onClick={toggleMute} title="Muet (M)">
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
              aria-label="Volume"
            />
          </div>
          {live ? (
            <span className="live-pill">
              <i /> EN DIRECT
            </span>
          ) : (
            <span className="time">
              {fmtTime(shownTime)} <em>/ {fmtTime(dur)}</em>
            </span>
          )}
          <div className="grow" />
          {document.pictureInPictureEnabled && (
            <button className="icon-btn" onClick={pip} title="Image dans l’image">
              <Icon name="pip" size={19} />
            </button>
          )}
          <button className="icon-btn" onClick={toggleFs} title="Plein écran (F)">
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
