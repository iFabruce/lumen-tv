// Remote-control (D-pad) navigation for Android TV: the arrow keys move the
// focus to the nearest element in that direction, OK (Enter) activates it.
import { isTv } from './native';
import { play } from './sound';
import { settingsStore } from './storage';

const FOCUSABLE = 'button:not([disabled]), input, select, [tabindex="0"]';
// Star buttons inside a card/row are reached from the detail view instead.
const SKIP = '.poster .fav-btn, .channel .fav-btn, .search-clear';

type Dir = 'up' | 'down' | 'left' | 'right';
const KEYS: Record<string, Dir> = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

/** Last element focused in the page, to come back to it from the menu. */
let lastInMain: HTMLElement | null = null;

function scope(): ParentNode {
  const modals = document.querySelectorAll('.modal-backdrop');
  return modals.length ? modals[modals.length - 1] : document;
}

const visible = (el: HTMLElement) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
};

/** Where the focus may go from `from`: the menu, a row and the page don't mix by accident. */
function candidates(from: HTMLElement, dir: Dir) {
  const rail = from.closest<HTMLElement>('.rail');
  const row = dir === 'left' || dir === 'right' ? from.closest<HTMLElement>('[data-row]') : null;
  const root = rail ?? row ?? scope();
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => !el.matches(SKIP) && (rail || !el.closest('.rail')) && visible(el),
  );
}

/** Distance between [a1,a2] and [b1,b2]; 0 when they overlap. */
const gap = (a1: number, a2: number, b1: number, b2: number) => Math.max(0, b1 - a2, a1 - b2);

function nearest(from: HTMLElement, dir: Dir) {
  const c = from.getBoundingClientRect();
  const tol = 4;
  let best: HTMLElement | null = null;
  let bestScore = Infinity;
  for (const el of candidates(from, dir)) {
    if (el === from || el.contains(from) || from.contains(el)) continue;
    const r = el.getBoundingClientRect();
    let main: number;
    let cross: number;
    if (dir === 'down') {
      if (r.top < c.bottom - tol) continue;
      main = r.top - c.bottom;
      cross = gap(c.left, c.right, r.left, r.right);
    } else if (dir === 'up') {
      if (r.bottom > c.top + tol) continue;
      main = c.top - r.bottom;
      cross = gap(c.left, c.right, r.left, r.right);
    } else if (dir === 'right') {
      if (r.left < c.right - tol) continue;
      main = r.left - c.right;
      cross = gap(c.top, c.bottom, r.top, r.bottom);
    } else {
      if (r.right > c.left + tol) continue;
      main = c.left - r.right;
      cross = gap(c.top, c.bottom, r.top, r.bottom);
    }
    const score = Math.max(0, main) + cross * 3;
    if (score < bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}

export const calm = () => settingsStore.get().calm || matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Scrolls every container so that `el` is comfortably in view. Rows keep the
 * focused card near the left edge, so the eye does not have to follow it.
 * The browser's own smooth scrolling runs off the main thread.
 */
export function reveal(el: HTMLElement, instant = false) {
  const behavior = instant || calm() ? 'auto' : 'smooth';
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const style = getComputedStyle(p);
    const x = p.scrollWidth > p.clientWidth + 1 && /auto|scroll/.test(style.overflowX);
    const y = p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(style.overflowY);
    if (!x && !y) continue;
    const box = p.getBoundingClientRect();
    // A whole row comes into view with its title, not just the card.
    const row = el.closest<HTMLElement>('.row');
    const r = (y && row && p.contains(row) ? row : el).getBoundingClientRect();
    const own = el.getBoundingClientRect();
    let left = p.scrollLeft;
    let top = p.scrollTop;
    if (x) {
      if (p.hasAttribute('data-row')) left += own.left - box.left - parseFloat(style.paddingLeft);
      else if (own.left < box.left + 16) left += own.left - box.left - 16;
      else if (own.right > box.right - 16) left += own.right - box.right + 16;
    }
    if (y) {
      if (row && p.contains(row)) top += r.top - box.top;
      else if (r.top < box.top + 24) top += r.top - box.top - 24;
      else if (r.bottom > box.bottom - 24) top += r.bottom - box.bottom + 24;
    }
    if (Math.abs(left - p.scrollLeft) > 1 || Math.abs(top - p.scrollTop) > 1) p.scrollTo({ left, top, behavior });
  }
}

function focus(el: HTMLElement, instant = false) {
  el.focus({ preventScroll: true });
  reveal(el, instant);
}

const CONTENT = '[data-autofocus], .prog, .channel.sel, .channel, .poster, .tile, .card';
// Only what is on screen: focusing a hidden control (the close button, hidden on TV) does nothing and freezes the remote.
const seen = (css: string) => [...scope().querySelectorAll<HTMLElement>(css)].find((el) => visible(el) && !el.matches(':disabled')) ?? null;
const start = () => seen(CONTENT) ?? seen('.cat.active, .btn.primary, input') ?? seen('button:not(.rail-btn), select');

/** After choosing a page in the menu: the focus goes into it as soon as it has content. */
let entering = 0;
export function enterPage() {
  if (!isTv) return;
  lastInMain = null;
  window.clearInterval(entering);
  let tries = 0;
  entering = window.setInterval(() => {
    const active = document.activeElement;
    // The user moved on meanwhile: leave the focus alone.
    if (++tries > 100 || (active && active !== document.body && !active.matches('.rail-btn.active'))) return window.clearInterval(entering);
    const first = scope() === document ? document.querySelector<HTMLElement>(CONTENT) : null;
    if (!first) return;
    window.clearInterval(entering);
    focus(first, true);
  }, 80);
}

function onKey(e: KeyboardEvent) {
  const dir = KEYS[e.key];
  if (!dir || e.defaultPrevented) return;
  const active = document.activeElement as HTMLElement | null;
  // Left/right move the caret inside a text field.
  if (active instanceof HTMLInputElement && (dir === 'left' || dir === 'right') && active.value) return;
  e.preventDefault();
  if (!active || active === document.body || active.matches('.modal') || !scope().contains(active)) {
    const first = start();
    if (first) focus(first);
    return;
  }
  let next = nearest(active, dir);
  const modal = scope() !== document;
  if (!modal) {
    if (!next && dir === 'left' && !active.closest('.rail')) {
      lastInMain = active;
      next = document.querySelector<HTMLElement>('.rail-btn.active');
    } else if (dir === 'right' && active.closest('.rail')) {
      next = lastInMain?.isConnected && visible(lastInMain) ? lastInMain : start();
    }
  }
  if (!next) return play('edge');
  play('move');
  focus(next, e.repeat);
}

/** Called by the Android Back key. Returns true when the app handled it. */
function back(): boolean {
  if (document.querySelector('.modal-backdrop')) {
    play('back');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    return true;
  }
  const active = document.activeElement as HTMLElement | null;
  if (active?.tagName === 'INPUT') {
    active.blur();
    return true;
  }
  // From the page: to the menu; from the menu: to the home page. Then the app offers to quit.
  const current = document.querySelector<HTMLElement>('.rail-btn.active');
  if (isTv && current && active && !active.closest('.rail')) {
    lastInMain = active;
    play('back');
    current.focus();
    return true;
  }
  const home = document.querySelector<HTMLElement>('.rail-btn[data-tab="home"]');
  if (home && current && current !== home) {
    play('back');
    home.click();
    home.focus();
    return true;
  }
  return false;
}

export function initTv() {
  (window as unknown as Record<string, unknown>).lumenBack = back;
  // One sound for every control, whatever pressed it.
  document.addEventListener(
    'click',
    (e) => {
      const el = (e.target as HTMLElement).closest?.('button, [role="button"]');
      if (el && !el.hasAttribute('data-quiet')) play('select');
    },
    true,
  );
  const applyCalm = () => document.documentElement.classList.toggle('calm', settingsStore.get().calm);
  applyCalm();
  settingsStore.subscribe(applyCalm);
  if (!isTv) return;
  document.documentElement.classList.add('tv');
  window.addEventListener('keydown', onKey);
}
