// Programme reminders. This list is the reference; on Android it is handed to
// the system (Reminders.kt), which rings even when the page is asleep.
import { locale, translate } from './i18n';
import { bridge } from './native';
import { play } from './sound';
import { createStore } from './storage';
import { toast } from './toast';
import { clock } from './hooks';

export interface Reminder {
  id: string;
  /** Account and stream the programme belongs to. */
  acc: string;
  ch: number;
  channel: string;
  title: string;
  start: number;
  end: number;
}

export const LEAD = 5 * 60e3;
export const remindersStore = createStore<Reminder[]>('lumen.reminders', []);
export const reminderId = (ch: number, start: number) => `${ch}-${start}`;

const DAY = 24 * 3600e3;
export function dayLabel(ms: number) {
  const midnight = new Date().setHours(0, 0, 0, 0);
  const d = Math.floor((ms - midnight) / DAY);
  const hour = new Date(ms).getHours();
  if (d === 0) return hour >= 18 ? translate('ce soir', 'tonight') : translate('aujourd’hui', 'today');
  if (d === 1) return hour < 5 ? translate('cette nuit', 'tonight') : translate('demain', 'tomorrow');
  return new Date(ms).toLocaleDateString(locale, { weekday: 'long' });
}
export const whenLabel = (ms: number) => translate(`${dayLabel(ms)} à ${clock(ms)}`, "{0} at {1}", dayLabel(ms), clock(ms));

export function addReminder(r: Omit<Reminder, 'id'>) {
  const id = reminderId(r.ch, r.start);
  remindersStore.set((l) => [...l.filter((x) => x.id !== id), { ...r, id }].sort((a, b) => a.start - b.start));
}
export const removeReminder = (id: string) => remindersStore.set((l) => l.filter((x) => x.id !== id));

/** Adds or removes, and says so. */
export function toggleReminder(r: Omit<Reminder, 'id'>) {
  const id = reminderId(r.ch, r.start);
  if (remindersStore.get().some((x) => x.id === id)) {
    removeReminder(id);
    play('back');
    toast(translate('Rappel retiré', 'Reminder removed'), 'bell');
  } else {
    addReminder(r);
    play('done');
    toast(translate(`Rappel ajouté : ${r.title}, ${whenLabel(r.start)}`, "Reminder added: {0}, {1}", r.title, whenLabel(r.start)), 'bell');
  }
}

export function initReminders(watch: (ch: number) => void) {
  const prune = () => {
    const now = Date.now();
    if (remindersStore.get().some((r) => r.end < now)) remindersStore.set((l) => l.filter((r) => r.end >= now));
  };
  prune();
  window.setInterval(prune, 60e3);
  if (bridge) {
    const push = () => bridge!.setReminders(JSON.stringify(remindersStore.get()));
    push();
    remindersStore.subscribe(push);
    return;
  }
  // Browser: rings while the page is open.
  const rung = new Set<string>();
  window.setInterval(() => {
    const now = Date.now();
    for (const r of remindersStore.get()) {
      if (rung.has(r.id) || now < r.start - LEAD || now > r.end) continue;
      rung.add(r.id);
      play('remind');
      toast(`${clock(r.start)} · ${r.title} sur ${r.channel}`, 'bell', { label: translate('Regarder', 'Watch'), run: () => watch(r.ch) });
    }
  }, 10e3);
}
