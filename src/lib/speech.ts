// Understanding of French and English phrases: pure functions, no access to the catalogue.
import { norm } from './hooks';
import type { Leveling } from './native';

export type Tab = 'home' | 'live' | 'guide' | 'sport' | 'movies' | 'series';
export type Library = 'live' | 'movies' | 'series';
export type Intent =
  | { type: 'key'; key: string; value?: number; say: string }
  | { type: 'volume'; set?: number; by?: number }
  | { type: 'leveling'; mode: Leveling }
  | { type: 'tab'; tab: Tab }
  | { type: 'number'; num: number }
  | { type: 'guide'; channel?: string; tonight?: boolean }
  | { type: 'remind'; what: string; channel?: string; /** minutes after midnight */ at?: number; tonight?: boolean; tomorrow?: boolean }
  | { type: 'reminders' }
  | { type: 'forget'; what: string }
  | { type: 'replay'; query: string }
  | { type: 'find'; kind: Library | 'any'; query: string; search: boolean };

const UNITS = ['zero', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix', 'onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize'];
const TENS: Record<string, number> = { vingt: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, cent: 100 };
export function toNumber(s: string): number | null {
  if (/^\d+$/.test(s)) return Number(s);
  if (s === 'une') return 1;
  const parts = s.split(' ').filter((p) => p !== 'et');
  let n = 0;
  for (const [i, p] of parts.entries()) {
    const unit = UNITS.indexOf(p);
    if (p === 'vingts' || (p === 'vingt' && parts[i - 1] === 'quatre')) n = (n - 4) + 80;
    else if (p in TENS) n += TENS[p];
    else if (unit >= 0) n += unit;
    else return null;
  }
  return parts.length ? n : null;
}

// Tried in order on the normalised phrase (lowercase, no accents or punctuation).
const KEYS: [RegExp, string, string][] = [
  [/^(pause|(mets|met|mettre) (en |sur )?pause)$/, 'pause', 'Pause'],
  [/^(lecture|play|reprends?|reprendre|continue|continuer|relance)( la lecture)?$/, 'play', 'Lecture'],
  [/^(stop|stoppe|arrete|arreter|quitte|ferme)( tout| la lecture| le film| la serie| la chaine| la video)?$/, 'stop', 'Arrêt'],
  [/^(chaine|episode|la|le)? ?(suivante?|d apres)$|^(passe a |mets )?(la chaine|l episode) suivante?$/, 'next', 'Suivant'],
  [/^(chaine|episode|la|le)? ?(precedente?|d avant)$|^(reviens a |mets )?(la chaine|l episode) precedente?$/, 'prev', 'Précédent'],
  [/^(coupe le (son|volume)|muet|silence|mets en muet)$/, 'muteon', 'Son coupé'],
  [/^(remets|retablis|active|reactive) le (son|volume)$/, 'muteoff', 'Son rétabli'],
  [/^(recommence|depuis le debut|reviens au debut|reprends? (du|au) debut)$/, 'restart', 'Depuis le début'],
  [/^(retour|reviens|en arriere)$/, 'back', 'Retour'],
  [/^(ok|valide|valider|selectionne)$/, 'ok', 'OK'],
  [/^(haut|en haut|monter)$/, 'up', 'Haut'],
  [/^(bas|en bas|descends|descendre)$/, 'down', 'Bas'],
  [/^(a )?gauche$/, 'left', 'Gauche'],
  [/^(a )?droite$/, 'right', 'Droite'],
];

const TABS: [RegExp, Tab][] = [
  [/^(accueil|l accueil|page d accueil)$/, 'home'],
  [/^(direct|le direct|chaines|les chaines|la tele|tele|television)$/, 'live'],
  [/^(films?|les films)$/, 'movies'],
  [/^(les |des )?(matchs?|redif(f?s|fusions?)?|replays?)( (de |des |du |a revoir )?(matchs?|foot|sport)?)?$/, 'sport'],
  [/^(series?|les series)$/, 'series'],
];

const POLITE = /^(?:est ce que )?(?:tu peux|peux tu|je veux|je voudrais|j aimerais) /;
const VERB =
  /^(mets moi|mets|met|mettre|lance moi|lance|lancer|regarder|regarde|voir|joue|ouvre|ouvrir|va sur|passe sur|allume|affiche|montre moi|montre|cherche moi|cherche|chercher|recherche|rechercher|trouve moi|trouve|trouver) /;

// ---- volume -------------------------------------------------------------------

const SOUND = '(?:le |du |de )?(?:son|volume)(?: de la tele)?';
const SET = new RegExp(`^(?:(?:mets|met|mettre|regle|monte|baisse|augmente|diminue|descends) )?${SOUND}(?: (?:a|au|sur))?(?: la)? (.+?)(?: pour ?cent)?$`);
const WORDS = new Set('un peu beaucoup bien encore le la les son volume de du tele fort plus moins legerement s il te plait mets met pas trop c est'.split(' '));

function volume(t: string): Intent | null {
  if (/^(c est |le son est |un peu )*trop fort$/.test(t) || t === 'pas si fort') return { type: 'volume', by: -15 };
  if (/^(c est |le son est )?(trop bas|pas assez fort|trop faible)$|^(je|on) n entends? (rien|pas)( bien)?$/.test(t)) return { type: 'volume', by: 10 };

  const set = SET.exec(t);
  if (set) {
    const v = set[1];
    const n = toNumber(v.replace(/ pour ?cent$/, ''));
    if (n != null) return { type: 'volume', set: n };
    if (/^(fond|max|maximum)$/.test(v)) return { type: 'volume', set: 100 };
    if (/^(min|minimum)$/.test(v)) return { type: 'volume', set: 5 };
    if (/^(moitie|milieu|moyen)$/.test(v)) return { type: 'volume', set: 50 };
  }

  const by = / de (\w+)(?: pour ?cent)?$/.exec(t);
  const amount = by ? toNumber(by[1]) : null;
  const body = amount != null ? t.slice(0, by!.index) : t;
  const words = body.split(' ');
  const has = (...w: string[]) => w.some((x) => words.includes(x));
  const up = has('monte', 'monter', 'augmente', 'augmenter', 'remonte') || /\bplus fort\b|\bvolume plus\b|\bplus de (son|volume)\b/.test(body);
  const down = has('baisse', 'baisser', 'diminue', 'diminuer', 'rebaisse', 'reduis') || /\bmoins fort\b|\bvolume moins\b|\bmoins de (son|volume)\b/.test(body);
  if (up === down && !(down && /baisse/.test(body))) return null;
  // Only volume words around the verb: "monte le son", never "monte Cristo".
  const rest = words.filter((w) => !/^(re)?(monte|baisse|augmente|diminue|reduis)r?$/.test(w));
  if (!rest.every((w) => WORDS.has(w))) return null;
  const step = amount ?? (/\bun peu\b|legerement/.test(body) ? 5 : has('beaucoup', 'bien') ? 20 : 10);
  return { type: 'volume', by: down ? -step : step };
}

// ---- evened-out volume -----------------------------------------------------------

/** "équilibre le son", "active le mode nuit", "désactive le volume équilibré". */
function leveling(t: string): Leveling | null {
  const off = /^(desactive|desactiver|arrete|arreter|enleve|coupe|retire|stop) /.test(t);
  if (/^((des)?active[rz]?|mets|met|passe|arrete|enleve|coupe|retire|stop|en|le|au|du)?( (en|le|au|du|son|volume))* ?mode nuit$/.test(t)) return off ? 'NORMAL' : 'NIGHT';
  if (/^(remets |mets )?(le )?(son|volume) (d origine|original)$/.test(t)) return 'OFF';
  if (/\b(son|volume) (equilibre|automatique|auto|egalise|stable)$/.test(t)) return off ? 'OFF' : 'NORMAL';
  if (/^(equilibre|equilibrer|egalise|egaliser|stabilise|ajuste|regle) (automatiquement )?(le |mon )?(son|volume)( automatiquement)?$/.test(t)) return 'NORMAL';
  return null;
}

// ---- guide and reminders --------------------------------------------------------

/** Takes "ce soir", "demain" and "à 21 h 10" out of a phrase. */
function when(t: string) {
  let rest = ` ${t} `;
  let at: number | undefined;
  const hour = / (?:a|vers|de) (\d{1,2}) ?h(?:eures?)? ?(\d{2})? /.exec(rest);
  if (hour && Number(hour[1]) < 24) {
    at = Number(hour[1]) * 60 + Number(hour[2] ?? 0);
    rest = rest.replace(hour[0], ' ');
  }
  const tonight = / (ce soir|de ce soir|en prime time) /.test(rest);
  const tomorrow = / (de )?demain( soir)? /.test(rest);
  rest = rest.replace(/ (de )?(ce soir|demain soir|demain|maintenant|en ce moment|actuellement|aujourd hui|en prime time) /g, ' ');
  return { rest: rest.trim(), at, tonight: tonight || undefined, tomorrow: tomorrow || undefined };
}

const GUIDE = /^(?:(?:ouvre|affiche|montre|montre moi|mets|va sur|voir) )?(?:le |la |les )?(?:guide(?: tv| tele| des programmes)?|programmes?(?: tv| tele)?|grille(?: tv| des programmes)?)(?: (?:de |du |d |sur |pour )?(?:la chaine )?(.+))?$/;
const ASK = /^(?:qu est ce qu il y a|qu est ce qui passe|qu est ce qu on regarde|il y a quoi|y a quoi|qu y a t il|que passe t il|quoi|c est quoi|on passe quoi|il passe quoi)(?: (?:a la tele|a la television|comme programme|le programme))?(?: (?:sur|de) (?:la chaine )?(.+))?$/;
const REMIND = /^(?:rappelle|rappeler|rappel|previens|avertis|(?:mets|ajoute|programme|cree) un rappel)(?: moi)?(?: (?:pour|de regarder|de voir|quand il y a|quand commence|quand))? (.+)$/;

// Match whole commands so a title containing a command stays searchable.
const englishKeys: Record<string, string> = {
  play: 'play', resume: 'play', pause: 'pause', stop: 'stop', back: 'back', restart: 'restart',
  next: 'next', previous: 'prev', mute: 'muteon', unmute: 'muteoff', ok: 'ok',
  up: 'up', down: 'down', left: 'left', right: 'right',
};

function englishCommand(full: string): Intent | null {
  const phrase = full.replace(/^please /, '').replace(/ please$/, '');
  const key = phrase.replace(/^(next|previous) (channel|episode)$/, '$1');
  if (Object.hasOwn(englishKeys, key)) return { type: 'key', key: englishKeys[key], say: phrase };
  const volume = /^(?:set )?(?:the )?volume (?:to )?(\d{1,3})(?: percent)?$/.exec(phrase);
  if (volume) return { type: 'volume', set: Number(volume[1]) };
  const change = /^(?:turn (?:the )?volume |volume )(up|down)(?: by (\d+))?$/.exec(phrase);
  if (change) return { type: 'volume', by: (change[1] === 'up' ? 1 : -1) * Number(change[2] ?? 10) };
  const guide = /^(?:what s on|what is on|open guide|tv guide)( tonight)?(?: on (.+))?$/.exec(phrase);
  if (guide) return { type: 'guide', tonight: !!guide[1], channel: guide[2] };
  if (/^(show |list )?(my )?reminders$/.test(phrase)) return { type: 'reminders' };
  const reminder = /^remind me (?:about |to watch )?(.+)$/.exec(phrase);
  if (reminder) {
    const time = / at (\d{1,2})(?: (\d{2}))? ?(am|pm)?$/.exec(reminder[1]);
    let what = reminder[1];
    let at: number | undefined;
    if (time) {
      const h = Number(time[1]), m = Number(time[2] ?? 0);
      if (m >= 60 || h >= 24 || (time[3] && (h < 1 || h > 12))) return null;
      at = (time[3] ? h % 12 + (time[3] === 'pm' ? 12 : 0) : h) * 60 + m;
      what = what.slice(0, time.index);
    }
    const [title, channel] = what.split(' on ');
    return { type: 'remind', what: title, channel, at };
  }
  const replay = /^replay (?:the )?(.+?)(?: match)?$/.exec(phrase);
  if (replay) return { type: 'replay', query: replay[1] };
  const command = /^(watch|play|find|search for|open|go to|channel) (.+)$/.exec(phrase);
  if (!command) return null;
  const query = command[2];
  const tabs: Record<string, Tab> = { home: 'home', 'live tv': 'live', movies: 'movies', series: 'series', sports: 'sport', guide: 'guide' };
  if (Object.hasOwn(tabs, query)) return { type: 'tab', tab: tabs[query] };
  if (/^\d+$/.test(query)) return { type: 'number', num: Number(query) };
  return { type: 'find', kind: command[1] === 'channel' ? 'live' : 'any', query, search: ['find', 'search for'].includes(command[1]) };
}

export function parse(text: string): Intent | null {
  let full = norm(text).replace(/ (s il te plait|s il vous plait|stp|svp|merci)$/, '');
  if (!full) return null;
  full = full.replace(POLITE, '');
  const english = englishCommand(full);
  if (english) return english;
  const even = leveling(full);
  if (even) return { type: 'leveling', mode: even };
  for (const [re, key, say] of KEYS) if (re.test(full)) return { type: 'key', key, say };
  const vol = volume(full);
  if (vol) return vol;

  const seek = /^(avance|recule|reviens)(?: (?:de|en arriere de))?(?: (\w+))?(?: (secondes?|minutes?|heures?))?$/.exec(full);
  if (seek) {
    const n = seek[2] ? toNumber(seek[2]) : 30;
    if (n != null) {
      const unit = seek[3]?.[0] === 'm' ? 60 : seek[3]?.[0] === 'h' ? 3600 : 1;
      const back = seek[1] !== 'avance';
      return { type: 'key', key: 'seek', value: n * unit * (back ? -1 : 1), say: back ? 'Recul' : 'Avance' };
    }
  }

  if (/^(?:(?:affiche|montre|montre moi|ouvre|voir) )?(?:mes|les) rappels$/.test(full)) return { type: 'reminders' };
  const forget = /^(?:annule|supprime|retire|enleve|efface) (?:mes rappels|(?:tous )?les rappels|le rappel|mon rappel)(?: (?:de |pour |d )?(.+))?$/.exec(full);
  if (forget) return { type: 'forget', what: forget[1] ?? '' };
  const remind = REMIND.exec(full);
  if (remind) {
    const w = when(remind[1]);
    const on = /^(.*?) ?\bsur (?:la chaine )?(.+)$/.exec(w.rest);
    // "le film Marée basse" -> "marée basse"; "le film" alone -> nothing, the hour decides.
    const what = (on ? on[1] : w.rest).replace(/^(le|la|les|l) (programme|emission|film|serie|match|documentaire)( |$)(de |du |d )?/, '');
    return { type: 'remind', what, channel: on?.[2], at: w.at, tonight: w.tonight, tomorrow: w.tomorrow };
  }
  const g = when(full);
  const guide = GUIDE.exec(g.rest) ?? ASK.exec(g.rest);
  if (guide) return { type: 'guide', channel: guide[1], tonight: g.tonight };

  const verb = VERB.exec(full);
  const search = /^(cherche|recherche|trouve)/.test(verb?.[1] ?? '');
  const rest = verb ? full.slice(verb[0].length) : full;
  for (const [re, tab] of TABS) if (re.test(rest)) return { type: 'tab', tab };

  const chan = /^(?:la |le )?(?:chaine |numero |chaine numero )?(\w+)$/.exec(rest);
  if (chan && rest !== chan[1]) {
    const num = toNumber(chan[1]);
    if (num != null) return { type: 'number', num };
  }

  // "la redif du match PSG OM", "le replay de Lakers", "revoir le match de Lens"
  const again = /^(?:(?:la |le |les |une )?(?:redif(?:f?s|fusions?)?|replays?) (?:du |de |des |d )?(?:matchs? )?|(?:revoir )?(?:le |un |les )?matchs? )(?:(?:de |du |des |d |entre |l )(?:l )?)?(.+)$/.exec(rest.replace(/^revoir /, ''));
  if (again) return { type: 'replay', query: again[1].replace(/ (contre|et|vs) /g, ' ') };

  const kind = /^(?:(?:la|le|les|une?|des) )?(chaines?|films?|series?) (?:(?:qui s appelle|appelee?) )?(.+)$/.exec(rest);
  if (kind) {
    const k: Library = kind[1][0] === 'c' ? 'live' : kind[1][0] === 'f' ? 'movies' : 'series';
    return { type: 'find', kind: k, query: kind[2], search };
  }
  return { type: 'find', kind: 'any', query: rest, search };
}

// ---- matching ---------------------------------------------------------------

const QUALITY = /^(4k|8k|uhd|fhd|hd|sd|hevc|h265|h264|x265|1080p?|720p?|2160p?|raw|vip|multi|vf|vff|vfq|vost|vostfr|truefrench|french)$/;

/** "FR: TF1 FHD" -> ["tf1"], "|FR| Inception (2010) 4K" -> ["inception"]. */
export function titleTokens(name: string) {
  const bare = name
    .replace(/^\W*(?:[A-Z]{2}|FRA|ENG|USA|VOSTFR)\s*[|:\]\-–)]+\s*/, '')
    .replace(/[([](?:19|20)\d\d[)\]]/g, ' ')
    .replace(/ [-–] (?:19|20)\d\d$/, '');
  const all = norm(bare.normalize('NFKC')).split(' ');
  const kept = all.filter((t) => !QUALITY.test(t));
  return kept.length ? kept : all;
}

export const queryTokens = (q: string) => norm(q).replace(/\bcanal plus\b/g, 'canal+').split(' ').filter(Boolean);
const compact = (t: string[]) => t.map((x) => (toNumber(x) ?? x).toString()).join('').replace('canalplus', 'canal+');

/** 100 = same title, 50-99 = starts with it, 1-49 = contains every word, 0 = no. */
export function score(name: string, query: string[]) {
  const t = titleTokens(name);
  const q = compact(query);
  if (!q) return 0;
  if (compact(t) === q) return 100;
  for (let i = 1; i < t.length; i++) if (compact(t.slice(0, i)) === q) return Math.max(50, 90 - (t.length - i) * 5);
  const words = new Set(t.map((x) => compact([x])));
  return query.every((x) => words.has(compact([x]))) ? Math.max(1, 49 - t.length) : 0;
}
