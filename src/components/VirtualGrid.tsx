import { useEffect, useLayoutEffect, useRef, useState, type Key, type ReactNode } from 'react';

interface Props<T> {
  items: T[];
  getKey: (item: T) => Key;
  render: (item: T, index: number) => ReactNode;
  /** Fixed column count (1 = list). Otherwise computed from minWidth. */
  columns?: number;
  minWidth?: number;
  /** Fixed row height, or computed as width * aspect + extra. */
  rowHeight?: number;
  aspect?: number;
  extra?: number;
  gap?: number;
  padding?: number;
  activeIndex?: number;
  className?: string;
}

/** Only renders the visible rows: smooth scrolling with 100k items. */
export function VirtualGrid<T>({
  items,
  getKey,
  render,
  columns,
  minWidth = 160,
  rowHeight,
  aspect = 1,
  extra = 0,
  gap = 16,
  padding = 0,
  activeIndex,
  className,
}: Props<T>) {
  const ref = useRef<HTMLDivElement>(null);
  const raf = useRef(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [top, setTop] = useState(0);

  useLayoutEffect(() => {
    const el = ref.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth - padding * 2, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [padding]);

  const w = size.w;
  // Phones: three posters side by side.
  const cols = columns ?? Math.max(w < 560 ? 3 : 1, Math.floor((w + gap) / (minWidth + gap)));
  const itemW = (w - gap * (cols - 1)) / cols;
  const itemH = rowHeight ?? itemW * aspect + extra;
  const rowH = itemH + gap;
  const rows = Math.ceil(items.length / cols);

  useEffect(() => {
    const el = ref.current;
    if (!el || activeIndex == null || activeIndex < 0 || !rowH) return;
    const y = padding + Math.floor(activeIndex / cols) * rowH;
    if (y < el.scrollTop) el.scrollTop = y - padding;
    else if (y + itemH > el.scrollTop + el.clientHeight) el.scrollTop = y + itemH - el.clientHeight + padding;
  }, [activeIndex, cols, rowH, itemH, padding]);

  const onScroll = () => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => ref.current && setTop(ref.current.scrollTop));
  };

  const cells: ReactNode[] = [];
  if (w > 0 && rowH > 0) {
    const overscan = 4;
    const first = Math.max(0, Math.floor(top / rowH) - overscan);
    const last = Math.min(rows - 1, Math.ceil((top + size.h) / rowH) + overscan);
    for (let r = first; r <= last; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (i >= items.length) break;
        cells.push(
          <div
            key={getKey(items[i])}
            className="vcell"
            style={{
              transform: `translate(${padding + c * (itemW + gap)}px, ${padding + r * rowH}px)`,
              width: itemW,
              height: itemH,
            }}
          >
            {render(items[i], i)}
          </div>,
        );
      }
    }
  }

  return (
    <div ref={ref} className={`vgrid ${className ?? ''}`} onScroll={onScroll}>
      <div style={{ height: Math.max(0, rows * rowH - gap) + padding * 2, position: 'relative' }}>{cells}</div>
    </div>
  );
}
