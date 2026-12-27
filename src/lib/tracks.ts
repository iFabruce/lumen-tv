// Languages and subtitles, whatever the format they come from.
import { locale, translate } from './i18n';
import { settingsStore } from './storage';

export interface Track {
  id: string;
  /** ISO 639 code as written in the stream; may be empty. */
  lang: string;
  title?: string;
  /** Audio description, for the visually impaired. */
  described?: boolean;
  /** False: the browser has no decoder for it (Dolby, DTS). */
  playable: boolean;
}
export interface Cue {
  start: number;
  end: number;
  text: string;
}

// ISO 639-2 has two codes for some languages; browsers only know one of them.
const ALIAS: Record<string, string> = {
  fre: 'fr', fra: 'fr', eng: 'en', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', dut: 'nl', nld: 'nl', ara: 'ar',
  gre: 'el', chi: 'zh', cze: 'cs', rum: 'ro', per: 'fa', slo: 'sk', alb: 'sq', arm: 'hy', geo: 'ka', ice: 'is', mac: 'mk', may: 'ms',
};
export const langOf = (code: string) => {
  const c = code.trim().toLowerCase().split(/[-_]/)[0];
  return ['', 'und', 'unk', 'mis', 'zxx'].includes(c) ? '' : (ALIAS[c] ?? c);
};

let names: Intl.DisplayNames | null = null;
function langName(code: string) {
  const c = langOf(code);
  if (!c) return '';
  if (c === 'qaa' || c === 'mul') return translate('Version originale', 'Original audio');
  if (c === 'qad') return translate('Audiodescription', 'Audio description');
  try {
    names ??= new Intl.DisplayNames([locale], { type: 'language' });
    const n = names.of(c) ?? c;
    return n === c ? c.toUpperCase() : n[0].toUpperCase() + n.slice(1);
  } catch {
    return c.toUpperCase();
  }
}

/** Names shown in the menu, numbered when two tracks would read the same. */
export function labels(tracks: Track[]) {
  const base = tracks.map((t, i) => {
    const name = langName(t.lang) || t.title || translate(`Piste ${i + 1}`, "Track {0}", i + 1);
    const extra = t.described ? translate('audiodescription', 'audio description') : t.title && t.title !== name && t.title.length < 40 ? t.title : '';
    return extra ? `${name} (${extra})` : name;
  });
  return base.map((n, i) => (base.indexOf(n) === base.lastIndexOf(n) ? n : `${n} ${base.slice(0, i + 1).filter((x) => x === n).length}`));
}

/** Usual language first, among those that can be heard; undefined: leave the stream as it is. */
export function pickAudio(tracks: Track[]): string | undefined {
  const heard = tracks.filter((t) => t.playable);
  const lang = settingsStore.get().audioLang;
  const same = lang ? heard.filter((t) => langOf(t.lang) === lang) : [];
  return (same.find((t) => !t.described) ?? same[0] ?? (tracks[0]?.playable ? tracks[0] : heard[0]))?.id;
}
export function pickSub(tracks: Track[]): string {
  const lang = settingsStore.get().subLang;
  return (lang && tracks.find((t) => langOf(t.lang) === lang)?.id) || '';
}
export const rememberAudio = (t?: Track) => t && langOf(t.lang) && settingsStore.set((s) => ({ ...s, audioLang: langOf(t.lang) }));
/** No track: subtitles off. */
export const rememberSub = (t?: Track) => settingsStore.set((s) => ({ ...s, subLang: t ? langOf(t.lang) : '' }));
