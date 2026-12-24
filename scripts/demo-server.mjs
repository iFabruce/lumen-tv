// A small Xtream server with an invented catalogue, to work on Lumen without a subscription.
// Usage: npm run demo [-- video.mp4]   then log in with http://127.0.0.1:8099, demo, demo
// With a video, films and episodes play it. Live channels have a guide but no picture.
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';

const PORT = 8099;
const HOST = `http://127.0.0.1:${PORT}`;
const video = process.argv[2];

const LIVE = {
  Généralistes: ['Horizon 1', 'Canal Lumière', 'Télé Rivage', 'La Quatre'],
  Cinéma: ['Ciné Nuit', 'Ciné Classique', 'Grand Écran'],
  Découverte: ['Terre & Mer', 'Altitude', 'Archives TV'],
  Musique: ['Mélodie', 'Scène Live'],
};
const FILMS = {
  'Science-fiction': ['Dernière orbite', 'Les Marées de Titan', 'Signal faible', 'Hors du temps bleu'],
  Aventure: ['La Route des cimes', 'Le Phare oublié', 'Mille îles', 'Au nord des cartes'],
  Comédie: ['Un dimanche sans fin', 'Les Voisins du sixième', 'Café crème'],
  Thriller: ['Minuit moins une', 'La Chambre violette', 'Sans témoin'],
};
const SERIES = { Drames: ['Les Éclusiers', 'Quai numéro 9', 'La Maison d’hiver'], Policier: ['Brigade du port', 'Affaire non classée'], Animation: ['Pixel et Compagnie', 'Les Petits Astronomes'] };
const SHOWS = ['Journal', 'Le Grand Voyage', 'Documentaire : les abysses', 'Magazine de la semaine', 'Cinéma du soir', 'Concert', 'Météo', 'La Grande Enquête'];

const rows = (groups, from) => Object.entries(groups).flatMap(([, names], c) => names.map((name) => ({ name, cat: String(c + 1) }))).map((x, i) => ({ ...x, id: from + i }));
const cats = (groups) => Object.keys(groups).map((category_name, i) => ({ category_id: String(i + 1), category_name }));
const live = rows(LIVE, 100);
const films = rows(FILMS, 200);
const series = rows(SERIES, 300);
const everything = [...live, ...films, ...series];
const now = () => Math.floor(Date.now() / 1000);
const b64 = (s) => Buffer.from(s).toString('base64');
const art = (kind, id) => `${HOST}/art/${kind}/${id}.svg`;
const PLOT = 'Une histoire inventée pour la démonstration de Lumen.';

function guide(id) {
  const start = Math.floor(now() / 3600) * 3600 - 3600;
  const epg_listings = Array.from({ length: 24 }, (_, i) => ({
    title: b64(SHOWS[(i + id) % SHOWS.length]),
    description: b64(PLOT),
    start_timestamp: start + i * 3600,
    stop_timestamp: start + (i + 1) * 3600,
  }));
  return { epg_listings };
}

const actions = {
  get_live_categories: () => cats(LIVE),
  get_vod_categories: () => cats(FILMS),
  get_series_categories: () => cats(SERIES),
  get_live_streams: () => live.map((x, i) => ({ num: i + 1, name: x.name, stream_id: x.id, stream_icon: art('logo', x.id), category_id: x.cat, tv_archive: 0 })),
  get_vod_streams: () =>
    films.map((x, i) => ({ stream_id: x.id, name: x.name, stream_icon: art('poster', x.id), category_id: x.cat, rating: (6 + ((i * 7) % 30) / 10).toFixed(1), container_extension: 'mp4', added: now() - i * 86400, year: 2026 - (i % 5) })),
  get_series: () => series.map((x, i) => ({ series_id: x.id, name: x.name, cover: art('poster', x.id), category_id: x.cat, rating: 7 + (i % 3) / 2, releaseDate: '2025-10-01', last_modified: now() - i * 86400 })),
  get_vod_info: (q) => ({
    info: { plot: PLOT, genre: 'Démonstration', duration: '01:42:00', rating: 7.4, backdrop_path: [art('wide', q.get('vod_id'))], movie_image: art('poster', q.get('vod_id')) },
    movie_data: { container_extension: 'mp4' },
  }),
  get_series_info: (q) => ({
    info: { name: series.find((s) => s.id === Number(q.get('series_id')))?.name, plot: PLOT, cover: art('poster', q.get('series_id')), backdrop_path: [art('wide', q.get('series_id'))] },
    episodes: { 1: Array.from({ length: 6 }, (_, i) => ({ id: `${q.get('series_id')}${i}`, episode_num: i + 1, season: 1, title: `Épisode ${i + 1}`, container_extension: 'mp4', info: { duration: '00:48:00', plot: PLOT } })) },
  }),
  get_short_epg: (q) => guide(Number(q.get('stream_id'))),
  get_simple_data_table: (q) => guide(Number(q.get('stream_id'))),
};

const esc = (s) => s.replace(/&/g, '&amp;');
function picture(kind, id) {
  const name = everything.find((x) => x.id === id)?.name ?? 'Lumen';
  const hue = 205 + ((id * 47) % 110); // blue to pink, around the violet of Lumen
  const [w, h] = { poster: [400, 600], wide: [1280, 720], logo: [240, 240] }[kind] ?? [400, 600];
  const c = (d, s, l) => `hsl(${(hue + d) % 360} ${s}% ${l}%)`;
  const letters = name.replace(/[^\p{L}\p{N} ]/gu, '').split(' ').filter(Boolean).map((x) => x[0]).join('').slice(0, 2).toUpperCase();
  const lines = name.split(' ').reduce((a, x) => (a.length && (a.at(-1) + x).length < 13 ? [...a.slice(0, -1), `${a.at(-1)} ${x}`] : [...a, x]), []);
  const text = {
    logo: `<text x="120" y="152" font-size="92" text-anchor="middle">${letters}</text>`,
    poster: lines.map((t, i) => `<text x="32" y="${h - 40 - (lines.length - 1 - i) * 52}" font-size="44">${esc(t)}</text>`).join(''),
    wide: '',
  }[kind];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${c(0, 70, 58)}"/><stop offset="1" stop-color="${c(35, 65, 14)}"/></linearGradient></defs><rect width="100%" height="100%" rx="${kind === 'logo' ? 48 : 0}" fill="url(#g)"/><circle cx="${w * 0.7}" cy="${h * 0.32}" r="${w * 0.2}" fill="${c(30, 90, 78)}" opacity="${kind === 'logo' ? 0 : 0.85}"/><path d="M0 ${h * 0.62}Q${w * 0.3} ${h * 0.42} ${w * 0.55} ${h * 0.62}T${w} ${h * 0.55}V${h}H0z" fill="${c(45, 60, 10)}" opacity="${kind === 'logo' ? 0 : 0.8}"/><g fill="#fff" font-family="sans-serif" font-weight="700">${text}</g></svg>`;
}

http
  .createServer((req, res) => {
    const u = new URL(req.url, HOST);
    if (u.pathname === '/player_api.php') {
      const ok = u.searchParams.get('username') === 'demo' && u.searchParams.get('password') === 'demo';
      const auth = { user_info: { auth: ok ? 1 : 0, status: 'Active', exp_date: now() + 86400 * 365, max_connections: '1' }, server_info: { timezone: 'Europe/Paris' } };
      const action = u.searchParams.get('action');
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify(ok && action ? (actions[action]?.(u.searchParams) ?? []) : auth));
    }
    const pic = /^\/art\/(\w+)\/(\d+)/.exec(u.pathname);
    if (pic) {
      res.setHeader('content-type', 'image/svg+xml');
      return res.end(picture(pic[1], Number(pic[2])));
    }
    if (video && /^\/(movie|series)\//.test(u.pathname)) {
      const { size } = statSync(video);
      const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
      const start = m ? Number(m[1]) : 0;
      const end = m?.[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size) return res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      res.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(m && { 'content-range': `bytes ${start}-${end}/${size}` }) });
      return createReadStream(video, { start, end }).pipe(res);
    }
    res.writeHead(404).end();
  })
  .listen(PORT, '127.0.0.1', () => console.log(`\n  Serveur de démonstration : ${HOST}  (demo / demo)\n`));
