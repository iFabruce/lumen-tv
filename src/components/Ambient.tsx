import { useEffect, useRef, useState } from 'react';
import { createStore, useStore } from '../lib/storage';

/** Picture whose colours light the page behind the glass. */
const artStore = createStore<string | undefined>('', undefined, false);
export const setArt = (src?: string) => artStore.get() !== src && artStore.set(src);

/**
 * Soft light taken from a picture. It is drawn on a 16-pixel-wide canvas and
 * stretched: the blur costs nothing, even on a small TV box.
 */
export function Ambient({ src }: { src?: string }) {
  const [shared] = useStore(artStore);
  const art = src ?? shared;
  const [shown, setShown] = useState<{ n: number; img?: HTMLImageElement }[]>([{ n: 0 }]);
  useEffect(() => {
    let alive = true;
    const push = (img?: HTMLImageElement) => alive && setShown((l) => [...l.slice(-1), { n: l[l.length - 1].n + 1, img }]);
    if (!art) push();
    else {
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = art;
      img.decode().then(() => push(img), () => push());
    }
    return () => {
      alive = false;
    };
  }, [art]);
  return (
    <div className="ambient" aria-hidden="true">
      {shown.map((s) => s.img && <Glow key={s.n} img={s.img} />)}
    </div>
  );
}

function Glow({ img }: { img: HTMLImageElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const small = document.createElement('canvas');
    small.width = 16;
    small.height = 9;
    const ctx = ref.current!.getContext('2d')!;
    ctx.imageSmoothingQuality = 'high';
    const first = small.getContext('2d')!;
    first.imageSmoothingQuality = 'high';
    first.drawImage(img, 0, 0, 16, 9);
    ctx.drawImage(small, 0, 0, 96, 54);
  }, [img]);
  return <canvas ref={ref} width={96} height={54} />;
}
