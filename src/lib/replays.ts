import { translate } from './i18n';
// Matches that can be watched again, gathered from every sports channel the
// server keeps in archive (catch-up). Reading a programme title is guesswork:
// each provider writes "Football : Ligue 1 - PSG / OM" in its own way.
import { useEffect, useState } from 'react';
import { cached } from './cache';
import { norm, pretty } from './hooks';
import { recentStore } from './live';
import { titleTokens } from './speech';
import { favStore } from './storage';
import type { EpgItem, LiveStream, PastItem, Xtream } from './xtream';

export type Sport = 'Football' | 'Rugby' | 'Basket' | 'Tennis' | 'Moteurs' | 'Combat' | 'Autres';

export interface Broadcast extends PastItem {
  c: LiveStream;
}
export interface Match {
  id: string;
  /** Two teams, or a single event name. */
  teams: string[];
  sport: Sport;
  competition: string;
  /** Best channel first. */
  on: Broadcast[];
}

const SPORTS: [Sport, RegExp][] = [
  ['Rugby', /\b(rugby|top 14|pro d2|six nations|xv de france|tournoi des 6|investec)\b/],
  ['Basket', /\b(basket(ball)?|nba|wnba|euroligue|euroleague|betclic elite)\b/],
  ['Tennis', /\b(tennis|atp|wta|roland garros|wimbledon|us open|australian open|coupe davis|open d australie)\b/],
  ['Moteurs', /\b(f1|formule 1|formula 1|grand prix|moto ?gp|superbike|wrc|rallye|24 heures du mans|indycar|nascar)\b/],
  ['Combat', /\b(ufc|mma|boxe|boxing|bellator|kick ?boxing|judo|catch|wwe|pfl)\b/],
  ['Autres', /\b(hand(ball)?|volley(ball)?|hockey|nhl|nfl|super bowl|mlb|baseball|cyclisme|tour de france|giro|vuelta|golf|biathlon|ski|athletisme|natation|cricket|badminton|ping pong|tennis de table|starligue|water polo)\b/],
  ['Football', /\b(foot(ball)?|soccer|ligue [12]|ligue des champions|champions league|ligue europa|europa league|ligue conference|conference league|premier league|la ?liga|liga|serie [ab]|bundesliga|eredivisie|coupe de (france|la ligue|belgique|suisse)|fa cup|carabao cup|copa|supercoupe|ligue des nations|can \d*|coupe d afrique|euro 20\d\d|coupe du monde|mondial|qualifications|matchs? amicaux|saudi pro league|mls)\b/],
];
const STAGE = /^(\d+ ?(e|eme|er|ere|re|nd|nde)? (journee|tour|manche|etape)|journee \d+|j ?\d+|(1 )?(8|16|32)emes?|(quarts?|demies?|demi finales?|huitiemes?|seiziemes?)( de finale)?|(match )?(aller|retour)|finale|phase .*|groupe \w|poule \w|play ?offs?|barrages?|saison \d+.*|episode \d+.*|partie \d+|match( \d+)?|direct|live|rediff?(usion)?|replay|multi ?sports?|sports?|masculine?|feminine?|hommes|femmes|dames|messieurs|\d{4}([ /]\d{2,4})?|\d+)$/;
const NOT_A_MATCH =
  /\b(magazine|journal|jt|talk|debrief|avant match|apres match|avant course|zapping|best of|resumes?|highlights|documentaire|docu|film|serie(?! [ab]\b)|tous les buts|equipe (du soir|de greg|de choc)|(canal|late) (football|rugby|champions|sports?) club|after foot|rothen|plateau|legendes?|retro|les classiques|top \d+ des|essais libres|conference de presse|teleachat|programmes?|interview|portrait|emission|preview|review|tirage|inside|making of)\b/;

const SPORT_CHANNEL =
  /\b(sports?\d*|foot(ball)?\+?|bein|rmc sport|eurosport|equipe|dazn|ligue 1\+?|golf\+?|infosport|espn|sky sp|super ?sports?|nba|nfl|ufc|tennis|rugby|motogp|formula|f1|la ?liga|premier league|setanta|automoto|equidia|auto moto|bundesliga|serie a)\b/;
const GENERAL_CHANNEL = /^(tf1|france [2345]|m6|w9|tmc|canal\+( [a-z0-9]+)?|6ter|tfx|rtl9|rts .*|la une|tipik|rtl tvi|prime video.*|amazon.*|sfr sport.*)$/;

const sportOf = (t: string) => SPORTS.find(([, re]) => re.test(t))?.[0];
const label = (s: string) => {
  const n = norm(s);
  return STAGE.test(n) || !!sportOf(n);
};
const tidy = (s: string) => s.replace(/\s*[([].*?[)\]]\s*/g, ' ').replace(/^[\s,.;–-]+|[\s,.;–-]+$/g, '').trim();

/** "Ligue 1 : Paris-SG / Marseille" -> ["Paris-SG", "Marseille"]. */
export function teamsIn(text: string): string[] | null {
  for (const part of text.split(/\s*[:|•]\s+|\s*[:|•]\s*(?=\p{Lu})|\.\s+|\n|, /u).reverse()) {
    const bits = part
      .split(/\s+(?:-|–|—|\/|@|vs?\.?|contre|x)\s+|\s*\/\s*/i)
      .map(tidy)
      .filter((b) => b && !label(b));
    if (bits.length !== 2) continue;
    // Names, not sentences.
    if (bits.every((b) => b.length <= 34 && b.split(/\s+/).length <= 5 && /^[\p{Lu}\d]/u.test(b))) return bits;
  }
  return null;
}

/** Null when the programme is not a match, a race or a fight. */
export function readMatch(e: EpgItem, sportsChannel: boolean, channel = '') {
  const minutes = (e.end - e.start) / 60e3;
  const title = norm(e.title);
  if (minutes < 50 || minutes > 480 || NOT_A_MATCH.test(title)) return null;
  const lead = e.desc.slice(0, 160);
  const all = `${title} ${norm(lead)}`;
  const sport = sportOf(title) ?? sportOf(norm(lead)) ?? (sportsChannel ? sportOf(norm(channel)) : undefined);
  // A general channel must name the sport itself, in the title.
  if (!sportsChannel && !sportOf(title)) return null;
  const teams = teamsIn(e.title) ?? (sportsChannel || sport ? teamsIn(lead) : null);
  if (!teams && (!sport || minutes < 80 || !sportOf(title))) return null;
  const names = teams ?? [tidy(e.title)];
  const competition =
    [...e.title.split(/\s*[:|•]\s*|\s+[-–—]\s+/), ...lead.split(/\s*[:|•,]\s*|\.\s+|\s+[-–—]\s+/)]
      .map(tidy)
      .find((p) => p.length < 40 && !names.includes(p) && !!sportOf(norm(p)) && !/^(football|rugby|basket(ball)?|tennis|foot|sport|boxe|hand(ball)?)$/.test(norm(p))) ?? '';
  return { teams: names, sport: sport ?? ('Autres' as Sport), competition, all };
}

/** Archived channels likely to show sport, one per channel whatever its versions (HD, 4K…). */
export function sportChannels(api: Xtream, all: LiveStream[], category: (id: string) => string) {
  const favs = favStore.get();
  const recent = new Set(recentStore.get()[api.acc.id] ?? []);
  const best = new Map<string, { c: LiveStream; sports: boolean; rank: number }>();
  for (const c of all) {
    if (!c.archive) continue;
    const name = titleTokens(c.name).join(' ');
    const sports = SPORT_CHANNEL.test(name) || SPORT_CHANNEL.test(norm(category(c.cat)));
    if (!sports && !GENERAL_CHANNEL.test(name)) continue;
    const french = /^\W*FR\b/.test(c.name) || /\b(fr|france|french|francais)\b/.test(norm(category(c.cat)));
    const rank =
      (favs[`${api.acc.id}|live|${c.id}`] ? 16 : 0) + (recent.has(c.id) ? 8 : 0) + (french ? 6 : 0) + (sports ? 3 : 0) + (/\bFHD\b|1080/i.test(c.name) ? 1.5 : /\bHD\b/i.test(c.name) ? 1 : 0);
    const key = `${/^\W*([A-Z]{2})\b/.exec(c.name)?.[1] ?? ''}|${name}`;
    if (rank > (best.get(key)?.rank ?? -1)) best.set(key, { c, sports, rank });
  }
  return [...best.values()].sort((a, b) => b.rank - a.rank).slice(0, 60);
}

const sameName = (a: string) => norm(a).replace(/\b(fc|sc|as|rc|ac|ogc|losc|olympique de|stade|sg)\b/g, '').replace(/ /g, '') || norm(a);

/** One entry per match, whatever the number of channels and repeats. */
export function group(list: (Broadcast & NonNullable<ReturnType<typeof readMatch>>)[]): Match[] {
  const out = new Map<string, Match>();
  for (const { teams, sport, competition, all: _, ...b } of list) {
    // An event without teams ("Ligue 1") only merges with itself at the same hour.
    const id = teams.length > 1 ? teams.map(sameName).join('|') : `${sameName(teams[0])}|${Math.round(b.start / 36e5)}`;
    const m = out.get(id);
    if (!m) out.set(id, { id, teams, sport, competition, on: [b] });
    else {
      m.on.push(b);
      m.competition ||= competition;
    }
  }
  // The first broadcast is the match itself, the later ones are repeats.
  for (const m of out.values()) m.on.sort((a, b) => a.start - b.start);
  return [...out.values()].sort((a, b) => b.on[0].start - a.on[0].start);
}

export interface ReplayState {
  matches: Match[];
  /** Channels read so far, out of how many. */
  done: number;
  total: number;
  loading: boolean;
  error?: string;
}

/** Fills in as channels answer: the first matches show within a second or two. */
export function useReplays(api: Xtream, turn: number) {
  const [state, setState] = useState<ReplayState>({ matches: [], done: 0, total: 0, loading: true });
  useEffect(() => {
    let alive = true;
    setState({ matches: [], done: 0, total: 0, loading: true });
    (async () => {
      const [all, cats] = await Promise.all([api.liveStreams(), api.liveCategories().catch(() => [])]);
      const names = new Map(cats.map((c) => [c.id, c.name]));
      const channels = sportChannels(api, all, (id) => names.get(id) ?? '');
      const found: Parameters<typeof group>[0] = [];
      let done = 0;
      let failed = 0;
      let shown = 0;
      const show = (last: boolean) => {
        if (!alive || (!last && Date.now() - shown < 400)) return;
        shown = Date.now();
        const lost = last && failed > 0 && failed === done;
        setState({ matches: group(found), done, total: channels.length, loading: !last, error: lost ? translate('Le serveur ne répond pas', 'Server isn’t responding') : undefined });
      };
      const queue = channels.slice();
      // Few at a time: providers cut off clients that ask too much at once.
      await Promise.all(
        Array.from({ length: 2 }, async () => {
          for (let next = queue.shift(); next && alive; next = queue.shift()) {
            const { c, sports } = next;
            try {
              const list = await cached(`${api.acc.id}:past:${c.id}`, 2 * 3600e3, () => api.past(c, (e) => !!readMatch(e, sports, pretty(c.name))));
              for (const e of list) {
                const m = readMatch(e, sports, pretty(c.name));
                if (m) found.push({ ...e, ...m, c });
              }
            } catch {
              failed++;
              // Refused from the start: insisting would only get the account blocked.
              if (failed === 5 && done === 4) queue.length = 0;
            }
            done++;
            show(false);
          }
        }),
      );
      show(true);
    })().catch((e) => alive && setState({ matches: [], done: 0, total: 0, loading: false, error: e?.message || String(e) }));
    return () => {
      alive = false;
    };
  }, [api, turn]);
  return state;
}

/** Categories of the film library that hold recorded matches: shown with the matches, not among the new films. */
export const isSportCategory = (name: string) => /\b(sports?|foot(ball)?|matche?s?|nba|nfl|ufc|mma|wwe|rugby|tennis|f1|formule 1|ligue [12]|boxe)\b/.test(norm(name));
