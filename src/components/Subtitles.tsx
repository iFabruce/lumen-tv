// Subtitles drawn over the picture: text (films) or images (TV channels).
import { useEffect, useRef, useState, type RefObject } from 'react';
import { DvbSubDecoder, type SubPicture } from '../lib/dvbsub';
import type { Cue } from '../lib/tracks';

export interface SubSource {
  /** What to show at this time; the same value as long as nothing changes. */
  at(time: number): string | SubPicture | null;
  destroy?(): void;
}

/** Subtitles the relay reads as the film goes by. */
export function cueSource(url: string): SubSource {
  let cues: Cue[] = [];
  const load = () =>
    fetch(url)
      .then((r) => r.json())
      .then((c) => (cues = c))
      .catch(() => {});
  void load();
  const timer = window.setInterval(load, 2000);
  return {
    at: (t) => cues.filter((c) => c.start <= t && t < c.end).map((c) => c.text).join('\n') || null,
    destroy: () => window.clearInterval(timer),
  };
}

/** Pictures of a TV channel. `time` is asked late: the player's clock may not be known on arrival. */
export function pictureSource() {
  const decoder = new DvbSubDecoder();
  let pages: { time: () => number | null; picture: SubPicture }[] = [];
  return {
    push(time: () => number | null, data: Uint8Array) {
      const picture = decoder.decode(data);
      if (picture) pages.push({ time, picture });
    },
    at(t: number) {
      let shown = -1;
      pages.forEach((p, i) => {
        const from = p.time();
        if (from != null && from <= t) shown = i;
      });
      if (shown < 0) return null;
      if (shown > 20) {
        pages = pages.slice(shown);
        shown = 0;
      }
      const { time, picture } = pages[shown];
      return picture.parts.length && t < time()! + picture.timeout ? picture : null;
    },
  };
}

export function Subtitles({ video, source, raised }: { video: RefObject<HTMLVideoElement | null>; source: SubSource | null; raised: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [text, setText] = useState('');

  useEffect(() => {
    if (!source) return;
    let drawn: SubPicture | null = null;
    let place = '';
    const tick = () => {
      const v = video.current;
      const c = canvas.current;
      if (!v || !c) return;
      const now = source.at(v.currentTime);
      setText(typeof now === 'string' ? now : '');
      const picture = now && typeof now === 'object' ? now : null;
      if (picture !== drawn) {
        drawn = picture;
        c.width = picture?.w ?? 1;
        c.height = picture?.h ?? 1;
        const g = c.getContext('2d')!;
        for (const p of picture?.parts ?? []) g.putImageData(p.image, p.x, p.y);
      }
      if (!picture || !v.videoWidth) return;
      // Same rectangle as the picture inside the player.
      const k = Math.min(v.clientWidth / v.videoWidth, v.clientHeight / v.videoHeight);
      const w = v.videoWidth * k;
      const h = v.videoHeight * k;
      const next = `left:${(v.clientWidth - w) / 2}px;top:${(v.clientHeight - h) / 2}px;width:${w}px;height:${h}px`;
      if (next !== place) c.style.cssText = place = next;
    };
    const timer = window.setInterval(tick, 100);
    return () => {
      window.clearInterval(timer);
      source.destroy?.();
      setText('');
      if (canvas.current) canvas.current.width = 1;
    };
  }, [source, video]);

  return (
    <>
      <canvas ref={canvas} className="sub-picture" width={1} height={1} />
      {text && (
        <div className={`sub-text ${raised ? 'raised' : ''}`}>
          <span>{text}</span>
        </div>
      )}
    </>
  );
}
