import { locale, translate } from '../lib/i18n';
import { useDeferredValue, useMemo, useState } from 'react';
import type { Movie, Xtream } from '../lib/xtream';
import { clock, fmtTime, matcher, norm, pretty, useAsync } from '../lib/hooks';
import { isNative, playNative } from '../lib/native';
import { isSportCategory, useReplays, type Broadcast, type Match, type Sport } from '../lib/replays';
import { progressKey, progressStore, resumeAt, saveProgress, useStore, watched, type Progress } from '../lib/storage';
import { focusSoon, useRequest } from '../lib/voice';
import { PlayerOverlay } from '../components/Player';
import { Empty, ErrorState, Img, Modal, SearchBox } from '../components/ui';
import { Icon, Loading } from '../components/Icon';
import { Row } from './HomeView';
import { MovieSheet } from './MoviesView';

const sportName = (sport: Sport) => ({ Basket: translate('Basket', 'Basketball'), Moteurs: translate('Moteurs', 'Motorsports'), Combat: translate('Combat', 'Combat sports'), Autres: translate('Autres', 'Other'), Football: 'Football', Rugby: 'Rugby', Tennis: 'Tennis' })[sport];
const ORDER: Sport[] = ['Football', 'Rugby', 'Basket', 'Tennis', 'Moteurs', 'Combat', 'Autres'];
const DAY = 864e5;
/** Matches overrun: this much is added after the announced end. */
const EXTRA = 30;

const repKey = (acc: string, b: Broadcast) => progressKey(acc, 'rep', `${b.c.id}-${b.start}`);

function dayLabel(ms: number) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ms).setHours(0, 0, 0, 0)) / DAY);
  if (days === 0) return translate('Aujourd’hui', 'Today');
  if (days === 1) return translate('Hier', 'Yesterday');
  const s = new Date(ms).toLocaleDateString(locale, { weekday: 'long', day: 'numeric', month: 'long' });
  return s[0].toUpperCase() + s.slice(1);
}

/** Every match that can still be watched, by day, without going through the channels. */
export function SportView({ api }: { api: Xtream }) {
  const [turn, setTurn] = useState(0);
  const r = useReplays(api, turn);
  const vod = useAsync(() => Promise.all([api.movies(), api.vodCategories()]), [api]);
  const [progress] = useStore(progressStore);
  const [sport, setSport] = useState<Sport | null>(null);
  const [q, setQ] = useState('');
  const dq = useDeferredValue(q.trim());
  const [open, setOpen] = useState<Match | null>(null);
  const [movie, setMovie] = useState<Movie | null>(null);
  const progOf = (m: Match) => m.on.map((b) => progress[repKey(api.acc.id, b)]).filter((p) => resumeAt(p)).sort((a, b) => b.t - a.t)[0] as Progress | undefined;

  const sports = ORDER.filter((s) => r.matches.some((m) => m.sport === s));
  const rows = useMemo(() => {
    const fits = matcher(dq);
    const list = r.matches.filter((m) => (!sport || m.sport === sport) && (!dq || fits(norm([...m.teams, m.competition, m.sport, ...m.on.map((b) => b.c.name)].join(' ')))));
    const days = new Map<string, Match[]>();
    const going = list.filter(progOf);
    if (going.length) days.set(translate('Reprendre', 'Continue watching'), going);
    for (const m of list) {
      const d = dayLabel(m.on[0].start);
      days.set(d, [...(days.get(d) ?? []), m]);
    }
    return [...days];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.matches, sport, dq, progress]);

  // Recorded matches some providers file among the films.
  const recorded = useMemo(() => {
    if (!vod.data || sport) return [];
    const [movies, cats] = vod.data;
    const fits = matcher(dq);
    return cats
      .filter((c) => isSportCategory(c.name))
      .slice(0, 12)
      .map((c) => ({ c, list: movies.filter((m) => m.cat === c.id && (!dq || fits(norm(m.name)))).sort((a, b) => b.added - a.added).slice(0, 40) }))
      .filter((x) => x.list.length);
  }, [vod.data, dq, sport]);

  // "la redif du match PSG" from the phone.
  useRequest('sport', true, (req) => {
    setSport(null);
    setQ(req.query ?? '');
    setOpen(null);
    focusSoon('.match');
  });

  const nothing = !rows.length && !recorded.length;
  return (
    <div className="sport">
      <header className="sport-top">
        <div>
          <h1>{translate('Matchs à revoir', 'Match replays')}</h1>
          <p className="muted" aria-live="polite">
            {r.loading ? (r.total ? translate(`Recherche en cours : ${r.done} chaînes sur ${r.total}`, `Searching ${r.done} of ${r.total} channels`) : translate('Recherche des matchs…', 'Looking for matches…')) : translate(`${r.matches.length} match${r.matches.length > 1 ? 's' : ''} sur ${r.total} chaîne${r.total > 1 ? 's' : ''}`, `${r.matches.length} match${r.matches.length === 1 ? '' : 'es'} on ${r.total} channel${r.total === 1 ? '' : 's'}`)}
          </p>
        </div>
        <SearchBox value={q} onChange={setQ} placeholder={translate("Équipe ou compétition", 'Team or competition')} />
      </header>
      {sports.length > 1 && (
        <div className="sport-chips" data-row>
          {[null, ...sports].map((s) => (
            <button key={s ?? 'all'} className={`chip ${sport === s ? 'active' : ''}`} aria-pressed={sport === s} onClick={() => setSport(s)}>
              {s ? sportName(s) : translate('Tous les sports', 'All sports')}
            </button>
          ))}
        </div>
      )}
      <div className="home-rows">
        {rows.map(([day, list]) => (
          <Row key={day} title={day}>
            {list.map((m) => (
              <MatchCard key={m.id} m={m} progress={watched(progOf(m))} onOpen={() => setOpen(m)} />
            ))}
          </Row>
        ))}
        {recorded.map(({ c, list }) => (
          <Row key={c.id} title={pretty(c.name)}>
            {list.map((m) => (
              <button key={m.id} className="card" onClick={() => setMovie(m)} aria-label={pretty(m.name)}>
                <Img src={m.icon} alt={pretty(m.name)} />
                <span className="card-note clamp">{pretty(m.name)}</span>
              </button>
            ))}
          </Row>
        ))}
        {nothing && r.loading && <Loading />}
        {nothing && !r.loading &&
          (r.error ? (
            <ErrorState message={r.error} onRetry={() => setTurn((t) => t + 1)} />
          ) : dq || sport ? (
            <Empty icon="search" title={translate("Aucun match trouvé", 'No matches found')} text={translate("Essayez un autre nom d’équipe.", 'Try another team name.')} />
          ) : r.total ? (
            <Empty icon="ball" title={translate("Aucun match à revoir pour le moment", 'No match replays available yet')} text={translate("Les chaînes de sport archivées n’ont diffusé aucun match reconnu ces derniers jours.", 'No matches were detected on archived sports channels in the last few days.')} />
          ) : (
            <Empty icon="ball" title={translate("Pas de rediffusion avec cet abonnement", 'Replays unavailable with this subscription')} text={translate("Votre fournisseur n’archive aucune chaîne de sport. Cette option s’appelle souvent « catch-up » ou « replay ».", 'Your provider doesn’t archive sports channels. This feature is often called catch-up or replay.')} />
          ))}
      </div>
      {open && <MatchSheet api={api} m={open} onClose={() => setOpen(null)} />}
      {movie && <MovieSheet api={api} movie={movie} onClose={() => setMovie(null)} />}
    </div>
  );
}

function MatchCard({ m, progress, onOpen }: { m: Match; progress: number; onOpen: () => void }) {
  const b = m.on[0];
  return (
    <button className="tile match" onClick={onOpen} aria-label={`${m.teams.join(translate(' contre ', ' vs '))}, ${m.competition || sportName(m.sport)}, ${pretty(b.c.name)}`}>
      <span className="match-comp">{m.competition || sportName(m.sport)}</span>
      <Img src={b.c.icon} alt={b.c.name} fit="contain" className="match-logo" />
      <span className={`match-teams ${m.teams.length < 2 ? 'single' : ''}`}>
        {m.teams.map((t) => (
          <b key={t}>{t}</b>
        ))}
      </span>
      <span className="match-when">
        {clock(b.start)} · {pretty(b.c.name)}
      </span>
      {progress > 0 && (
        <span className="progress">
          <span style={{ transform: `scaleX(${progress})` }} />
        </span>
      )}
    </button>
  );
}

function MatchSheet({ api, m, onClose }: { api: Xtream; m: Match; onClose: () => void }) {
  const [progress] = useStore(progressStore);
  const [web, setWeb] = useState<{ b: Broadcast; at: number } | null>(null);
  const title = m.teams.join(' – ');
  const at = (b: Broadcast) => resumeAt(progress[repKey(api.acc.id, b)]);
  const main = m.on.find(at) ?? m.on[0];
  const others = m.on.filter((b) => b !== main);
  const resume = at(main);

  const minutes = (b: Broadcast) => Math.max(1, Math.floor(Math.min(b.end + EXTRA * 60e3, Date.now()) / 60e3 - b.start / 60e3));
  const play = (b: Broadcast, startAt: number) => {
    if (!isNative) return setWeb({ b, at: startAt });
    const u = api.replayUrls(b.c.id);
    playNative({
      live: false,
      index: 0,
      startAt,
      replay: { start: b.at, minutes: minutes(b) },
      items: [{ url: u.ts, alts: [u.hls, u.old], title, subtitle: [m.competition, dayLabel(b.start), pretty(b.c.name)].filter(Boolean).join('  ·  '), key: repKey(api.acc.id, b) }],
    });
  };
  const fill = (t: string, b: Broadcast) => t.replace('{start}', b.at).replace('{minutes}', String(minutes(b)));

  return (
    <>
      <Modal onClose={onClose} className="match-sheet" label={title}>
        <p className="match-comp">{[sportName(m.sport), m.competition].filter(Boolean).join('  ·  ')}</p>
        <h2>{title}</h2>
        <p className="muted">
          {dayLabel(main.start)} {translate('à', 'at')} {clock(main.start)}, {pretty(main.c.name)}
        </p>
        <div className="detail-actions">
          {resume > 0 && (
            <button className="btn primary" data-autofocus="" onClick={() => play(main, resume)}>
              <Icon name="play" size={18} /> {translate('Reprendre à', 'Resume at')} {fmtTime(resume)}
            </button>
          )}
          <button className={`btn ${resume ? '' : 'primary'}`} data-autofocus={resume ? undefined : ''} onClick={() => play(main, 0)}>
            <Icon name={resume ? 'refresh' : 'play'} size={18} /> {resume ? translate('Depuis le début', 'Start over') : translate('Regarder', 'Watch')}
          </button>
        </div>
        {main.desc && <p className="plot">{main.desc}</p>}
        {others.length > 0 && (
          <div className="match-others">
            <h3>{translate('Autres diffusions', 'Other broadcasts')}</h3>
            {others.slice(0, 6).map((b) => (
              <button key={`${b.c.id}-${b.start}`} className="cat" onClick={() => play(b, at(b))}>
                <span className="cat-label">{pretty(b.c.name)}</span>
                <span className="cat-count">
                  {dayLabel(b.start)}, {clock(b.start)}
                </span>
              </button>
            ))}
          </div>
        )}
      </Modal>
      {web && (
        <PlayerOverlay
          sources={[fill(api.replayUrls(web.b.c.id).hls, web.b), fill(api.replayUrls(web.b.c.id).ts, web.b)]}
          title={title}
          subtitle={pretty(web.b.c.name)}
          startAt={web.at}
          onProgress={(pos, dur) => saveProgress(repKey(api.acc.id, web.b), pos, dur)}
          onEnded={() => setWeb(null)}
          onClose={() => setWeb(null)}
        />
      )}
    </>
  );
}
