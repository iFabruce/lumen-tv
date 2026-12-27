import { translate } from '../lib/i18n';
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, type KeyboardEvent } from 'react';
import type { EpgItem, LiveStream, Xtream } from '../lib/xtream';
import { clock, pretty, useAsync } from '../lib/hooks';
import { playLiveNative, recentStore } from '../lib/live';
import { isNative } from '../lib/native';
import { dayLabel, remindersStore, reminderId, removeReminder, toggleReminder, whenLabel } from '../lib/reminders';
import { play as sound } from '../lib/sound';
import { useFavs, useStore, useUi } from '../lib/storage';
import { calm } from '../lib/tv';
import { request, useRequest } from '../lib/voice';
import { Empty, ErrorState, Img, Modal } from '../components/ui';
import { Icon } from '../components/Icon';

const MIN = 60e3;
const HALF = 30 * MIN;
const ROW = 58;
const MINE = '__mine';
const ALL = '__all';
const floor = (ms: number) => Math.floor(ms / HALF) * HALF;

export function tonight() {
  const d = new Date();
  // After 9 pm "tonight" is now.
  d.setHours(20, 30, 0, 0);
  return Math.max(floor(Date.now()), d.getTime());
}

/** Programme grid: channels down, time across. One press plays what is on air or sets a reminder. */
export function GuideView({ api }: { api: Xtream }) {
  const acc = api.acc.id;
  const live = useAsync(() => api.liveStreams(), [api]);
  const cats = useAsync(() => api.liveCategories(), [api]);
  const favs = useFavs(acc, 'live');
  const [recent] = useStore(recentStore);
  const [reminders] = useStore(remindersStore);
  const [saved, setCat] = useUi(`guide.cat.${acc}`, '');
  const [listOpen, setListOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [start, setStart] = useState(() => floor(Date.now()));
  const [cursor, setCursor] = useState({ r: 0, t: Date.now() });
  const [, redraw] = useReducer((x: number) => x + 1, 0);

  const all = live.data ?? [];
  const mine = useMemo(() => {
    const rec = new Set(recent[acc] ?? []);
    return all.filter((c) => favs.has(c.id) || rec.has(c.id));
  }, [all, favs, recent, acc]);
  const known = saved === ALL || saved === MINE || cats.data?.some((c) => c.id === saved);
  const cat = known ? saved : mine.length > 3 ? MINE : (all[0]?.cat ?? ALL);
  const rows = useMemo(() => (cat === ALL ? all : cat === MINE ? mine : all.filter((c) => c.cat === cat)), [all, mine, cat]);

  // ---- geometry ---------------------------------------------------------------
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [top, setTop] = useState(0);
  const ready = !live.loading && !live.error;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ready]);
  const narrow = size.w < 620;
  const head = narrow ? 76 : 168;
  const span = (narrow ? 90 : size.w > 1200 ? 210 : 150) * MIN;
  const px = Math.max(0, size.w - head) / span;
  const end = start + span;

  const first = Math.max(0, Math.floor(top / ROW) - 2);
  const last = Math.min(rows.length - 1, Math.ceil((top + size.h) / ROW) + 1);
  const shown = useMemo(() => {
    const s = new Set<number>();
    for (let i = first; i <= last; i++) s.add(i);
    if (cursor.r < rows.length) s.add(cursor.r);
    return [...s];
  }, [first, last, cursor.r, rows.length]);

  useEffect(() => {
    // Rows flown over while scrolling fast are not worth a request.
    const t = window.setTimeout(() => {
      for (const i of [...shown].reverse()) {
        const c = rows[i];
        if (c && !api.epgNow(c.id)) api.epg(c.id).then(redraw, redraw);
      }
    }, 140);
    return () => window.clearTimeout(t);
  }, [api, rows, shown]);

  useEffect(() => {
    const t = window.setInterval(() => {
      setNow(Date.now());
      setStart((s) => Math.max(s, floor(Date.now())));
    }, 30e3);
    return () => window.clearInterval(t);
  }, []);

  // ---- focus ------------------------------------------------------------------
  const wanted = useRef(false);
  const inside = useRef(false);
  const programmes = (r: number) => (rows[r] ? api.epgNow(rows[r].id) : undefined);
  const at = (list: EpgItem[] | undefined, t: number) => {
    if (!list?.length) return -1;
    const i = list.findIndex((e) => e.end > t);
    return i < 0 ? list.length - 1 : i;
  };

  useEffect(() => {
    const lost = inside.current && document.activeElement === document.body;
    if (!wanted.current && !lost) return;
    const cells = box.current?.querySelectorAll<HTMLElement>(`[data-r="${cursor.r}"]`);
    if (!cells?.length) return;
    let el = cells[0];
    for (const c of cells) if (Number(c.dataset.s) <= cursor.t) el = c;
    wanted.current = false;
    el.focus({ preventScroll: true });
  });

  const show = useCallback((r: number, instant = false) => {
    const el = box.current;
    if (!el) return;
    const y = r * ROW;
    // Keeps one row visible on either side.
    const target = y < el.scrollTop + ROW ? y - ROW : y + 2 * ROW > el.scrollTop + el.clientHeight ? y + 2 * ROW - el.clientHeight : null;
    if (target != null) el.scrollTo({ top: Math.max(0, target), behavior: instant || calm() ? 'auto' : 'smooth' });
  }, []);

  const move = (r: number, t: number, instant?: boolean) => {
    wanted.current = true;
    setCursor({ r, t });
    show(r, instant);
    sound('move');
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const cell = (e.target as HTMLElement).closest<HTMLElement>('[data-r]');
    if (!cell) return;
    const r = Number(cell.dataset.r);
    const list = programmes(r);
    const i = list?.length ? list.findIndex((p) => p.start === Number(cell.dataset.p)) : -1;
    const base = floor(Date.now());
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const n = r + (e.key === 'ArrowDown' ? 1 : -1);
      if (n < 0) return; // to the buttons above
      e.preventDefault();
      if (n >= rows.length) return sound('edge');
      move(n, Math.max(cursor.t, start), e.repeat);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = i >= 0 ? list![i + 1] : undefined;
      if (!next) return sound('edge');
      let s = start;
      while (next.start > s + span - HALF) s += HALF;
      setStart(s);
      move(r, Math.max(next.start, s));
    } else if (e.key === 'ArrowLeft') {
      const prev = i > 0 ? list![i - 1] : undefined;
      if (prev && prev.end > base) {
        e.preventDefault();
        let s = start;
        while (prev.start < s && s > base) s -= HALF;
        setStart(s);
        move(r, Math.max(prev.start, s));
      } else if (start > base) {
        e.preventDefault();
        setStart(base);
        move(r, Date.now());
      } // else: to the menu
    }
  };

  const jump = (t: number) => {
    setStart(floor(t));
    setCursor((c) => ({ ...c, t }));
  };

  const category = (id: string) => cats.data?.find((c) => c.id === id)?.name;
  const watch = (c: LiveStream) => {
    if (isNative) playLiveNative(api, c, rows, category);
    else void request({ tab: 'live', id: c.id, play: true });
  };
  const press = (c: LiveStream, p?: EpgItem) => {
    if (!p || p.start <= Date.now()) return watch(c);
    toggleReminder({ acc, ch: c.id, channel: pretty(c.name), title: p.title, start: p.start, end: p.end });
  };

  // "guide de TF1 ce soir", asked by voice.
  const target = useRef<number | null>(null);
  useRequest('guide', ready, (q) => {
    const t = q.at ?? Date.now();
    jump(t);
    if (q.list) return setListOpen(true);
    if (q.id == null) return void (wanted.current = true);
    const c = all.find((x) => x.id === q.id);
    if (!c) return;
    if (!rows.includes(c)) setCat(c.cat);
    target.current = c.id;
    redraw();
  });
  useEffect(() => {
    if (target.current == null) return;
    const r = rows.findIndex((c) => c.id === target.current);
    if (r < 0) return;
    target.current = null;
    wanted.current = true;
    setCursor((c) => ({ ...c, r }));
    show(r, true);
  });

  if (live.error) return <ErrorState message={live.error} onRetry={live.reload} />;

  const channel = rows[cursor.r];
  const curList = programmes(cursor.r);
  const cur = curList?.[at(curList, cursor.t)];
  const reminded = channel && cur && reminders.some((x) => x.id === reminderId(channel.id, cur.start));
  const ticks = Array.from({ length: Math.ceil(span / HALF) }, (_, i) => start + i * HALF);

  return (
    <div className="guide">
      <header className="guide-top">
        <div className="guide-now">
          <h1>{cur?.title ?? (channel ? pretty(channel.name) : translate('Guide TV', 'TV guide'))}</h1>
          <p className="hero-meta">
            {cur && channel && <span>{pretty(channel.name)}</span>}
            {cur && <span>{translate(`${dayLabel(cur.start)}, ${clock(cur.start)} à ${clock(cur.end)}`, "{0}, {1} to {2}", dayLabel(cur.start), clock(cur.start), clock(cur.end))}</span>}
            {reminded && <span className="guide-do">{translate('Rappel activé', 'Reminder set')}</span>}
          </p>
          <p className="guide-desc">{cur?.desc}</p>
        </div>
        <div className="guide-tools" data-row>
          <select
            className="select"
            value={cat}
            aria-label={translate("Chaînes affichées", 'Channels shown')}
            onChange={(e) => {
              setCat(e.target.value);
              setCursor((c) => ({ ...c, r: 0 }));
              box.current?.scrollTo({ top: 0 });
            }}
          >
            {mine.length > 0 && <option value={MINE}>{translate('Mes chaînes', 'My channels')}</option>}
            <option value={ALL}>{translate('Toutes les chaînes', 'All channels')}</option>
            {cats.data?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button className={`chip ${start === floor(now) ? 'active' : ''}`} onClick={() => jump(Date.now())}>
            {translate('Maintenant', 'Now')}
          </button>
          <button className={`chip ${start === floor(tonight()) && start !== floor(now) ? 'active' : ''}`} onClick={() => jump(tonight())}>
            {translate('Ce soir', 'Tonight')}
          </button>
          <button className="chip" onClick={() => setListOpen(true)}>
            <Icon name="bell" size={16} /> {translate('Rappels', 'Reminders')}{reminders.length ? ` (${reminders.length})` : ''}
          </button>
        </div>
      </header>

      <div className="guide-body">
      <div className="guide-head" style={{ paddingLeft: head }} aria-hidden="true">
        {ticks.map((t) => (
          <span key={t} style={{ width: HALF * px }}>
            {clock(t)}
          </span>
        ))}
      </div>
      <div
        ref={box}
        className="guide-grid"
        onScroll={(e) => setTop(e.currentTarget.scrollTop)}
        onKeyDown={onKeyDown}
        onFocus={() => (inside.current = true)}
        onBlur={(e) => (inside.current = !e.relatedTarget && document.visibilityState === 'visible' && inside.current)}
        role="grid"
        aria-label={translate("Guide des programmes", 'TV guide')}
        aria-rowcount={rows.length}
      >
        {ready && rows.length === 0 && <Empty icon="guide" title={translate("Aucune chaîne ici", 'No channels here')} text={translate("Choisissez une autre catégorie.", 'Choose another category.')} />}
        <div style={{ height: rows.length * ROW, position: 'relative' }}>
          {shown.map((r) => {
            const c = rows[r];
            if (!c) return null;
            const list = api.epgNow(c.id);
            const cells = list?.filter((p) => p.end > start && p.start < end) ?? [];
            const cell = (key: string, s: number, e: number, p?: EpgItem, text?: string) => {
              const on = !p || p.start <= now;
              const bell = !!p && reminders.some((x) => x.id === reminderId(c.id, p.start));
              return (
                <button
                  key={key}
                  data-r={r}
                  data-s={s}
                  data-p={p?.start}
                  data-quiet={on ? undefined : ''}
                  className={`prog ${on && p ? 'on' : ''} ${bell ? 'bell' : ''}`}
                  style={{ left: head + (s - start) * px, width: Math.max(4, (e - s) * px - 3) }}
                  onFocus={() => (cursor.r !== r || cursor.t < s || cursor.t >= e) && setCursor({ r, t: s })}
                  onClick={() => press(c, p)}
                  aria-label={p ? `${pretty(c.name)}, ${p.title}, ${whenLabel(p.start)}${bell ? translate(', rappel activé', ', reminder set') : ''}` : `${pretty(c.name)}, regarder`}
                >
                  <b>
                    {bell && <Icon name="bell" size={13} filled />}
                    {p?.title ?? text}
                  </b>
                  {p && (e - s) * px > 110 && <span>{clock(p.start)}</span>}
                </button>
              );
            };
            return (
              <div key={c.id} className="guide-row" role="row" style={{ transform: `translateY(${r * ROW}px)`, height: ROW }}>
                <div className="guide-ch" style={{ width: head - 8 }} role="rowheader">
                  <Img src={c.icon} alt={c.name} fit="contain" className="ch-logo" />
                  {!narrow && <span>{pretty(c.name)}</span>}
                </div>
                {cells.length
                  ? cells.map((p) => cell(String(p.start), Math.max(p.start, start), Math.min(p.end, end), p))
                  : cell('none', start, end, undefined, list ? pretty(c.name) : '…')}
              </div>
            );
          })}
        </div>
      </div>
      {start === floor(now) && px > 0 && (
        <div className="guide-line" style={{ transform: `translateX(${head + (now - start) * px}px)` }} aria-hidden="true" />
      )}
      </div>
      {listOpen && <RemindersSheet onClose={() => setListOpen(false)} />}
    </div>
  );
}

function RemindersSheet({ onClose }: { onClose: () => void }) {
  const [list] = useStore(remindersStore);
  return (
    <Modal onClose={onClose} className="reminders" label={translate("Rappels", 'Reminders')}>
      <h2>{translate('Rappels', 'Reminders')}</h2>
      {list.length === 0 ? (
        <Empty icon="bell" title={translate("Aucun rappel", 'No reminders')} text={translate("Dans le guide, choisissez une émission à venir et appuyez sur OK. Vous serez prévenu 5 minutes avant.", 'Select an upcoming show in the guide and press OK. You’ll get a reminder 5 minutes before it starts.')} />
      ) : (
        <ul>
          {list.map((r) => (
            <li key={r.id}>
              <div>
                <b>{r.title}</b>
                <span>{`${r.channel}, ${whenLabel(r.start)}`}</span>
              </div>
              <button className="btn" onClick={() => removeReminder(r.id)} aria-label={translate(`Retirer le rappel ${r.title}`, "Remove reminder for {0}", r.title)}>
                {translate('Retirer', 'Remove')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
