// Local proxy for Xtream servers: removes CORS limits, follows redirects,
// passes Range through (VOD seeking) and rewrites HLS playlists so every
// segment also goes through the proxy. The upstream connection is closed as
// soon as the player lets go, so a zap never keeps two connections open.
// For films: /proxy/info lists the languages and subtitles, `audio=` puts one
// first, /proxy/cues returns the subtitles read so far (see media.mjs).
import { once } from 'node:events';
import { arrange, describe, recall, summary, watch } from './media.mjs';

const UA = 'VLC/3.0.20 LibVLC/3.0.20';
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];
const SILENCE = 15000; // no data for that long: the connection is dead
const RESUMES = 6;

const wrap = (ref, base) => '/proxy?url=' + encodeURIComponent(new URL(ref, base).href);

function rewritePlaylist(text, base) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const t = line.trim();
      if (!t) return line;
      if (t.startsWith('#')) return line.replace(/URI="([^"]+)"/g, (_, ref) => `URI="${wrap(ref, base)}"`);
      return wrap(t, base);
    })
    .join('\n');
}

export async function handleProxy(req, res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-headers', 'range');
  res.setHeader('access-control-expose-headers', 'content-length, content-range, accept-ranges');
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    return res.end();
  }

  const asked = new URL(req.url, 'http://local');
  const target = asked.searchParams.get('url');
  if (!target || !/^https?:\/\//i.test(target)) {
    res.statusCode = 400;
    return res.end('Paramètre url invalide');
  }

  const ac = new AbortController();
  res.on('close', () => ac.abort());
  const portal = asked.searchParams.get('portal') === '1';
  const login = {};
  if (portal) {
    const mac = req.headers['x-portal-mac'];
    const token = req.headers['x-portal-token'];
    if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(mac) || (token && !/^[\w.~-]+$/.test(token))) {
      res.writeHead(400).end();
      return;
    }
    login.cookie = 'mac=' + encodeURIComponent(mac);
    if (token) login.authorization = 'Bearer ' + token;
  }
  const open = (range) =>
    fetch(target, {
      headers: { ...login, 'user-agent': UA, accept: '*/*', 'accept-encoding': 'identity', ...(range && { range }) },
      signal: ac.signal,
      redirect: portal ? 'error' : 'follow',
    });

  if (asked.pathname.endsWith('/info')) return sendInfo(res, target, open);
  if (asked.pathname.endsWith('/cues')) return sendCues(res, target, asked.searchParams.get('sub'));

  let up;
  try {
    up = await open(req.headers.range);
  } catch (err) {
    if (!ac.signal.aborted && !res.headersSent) {
      res.statusCode = 502;
      res.end('Serveur injoignable : ' + (err?.cause?.code || err?.message || 'erreur'));
    }
    return;
  }

  if (portal) {
    res.writeHead(up.status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    try {
      return res.end(await up.text());
    } catch {
      return res.destroy();
    }
  }
  const type = up.headers.get('content-type') || '';
  const finalPath = new URL(up.url).pathname.toLowerCase();
  const isPlaylist = /mpegurl/i.test(type) || finalPath.endsWith('.m3u8') || finalPath.endsWith('.m3u');

  if (asked.searchParams.get('playlist') === '1') {
    // The importer resolves relative channel URLs itself, including redirects.
    res.setHeader('X-Playlist-Base', up.url);
    res.setHeader('cache-control', 'no-store');
  } else if (isPlaylist && up.ok) {
    try {
      const text = await up.text();
      res.statusCode = up.status;
      res.setHeader('content-type', 'application/vnd.apple.mpegurl');
      res.setHeader('cache-control', 'no-cache');
      return res.end(rewritePlaylist(text, up.url));
    } catch {
      return res.destroy();
    }
  }

  res.statusCode = up.status;
  for (const h of PASS_HEADERS) {
    const v = up.headers.get(h);
    if (v) res.setHeader(h, v);
  }
  if (!up.body) return res.end();

  // Bytes of the file being sent, when the server says so: a film cut on the way can then be resumed.
  const span = /^bytes (\d+)-(\d+)\//.exec(up.headers.get('content-range') || '');
  const whole = up.status === 200 && up.headers.get('accept-ranges') === 'bytes';
  let at = span ? Number(span[1]) : 0;
  const end = span ? Number(span[2]) + 1 : whole ? Number(up.headers.get('content-length')) : 0;
  const media = up.ok ? await recall(target)?.catch(() => null) : null;
  const patch = media && arrange(media, asked.searchParams.get('audio'));
  const watcher = media && watch(media, at);

  let tries = 0;
  while (up) {
    try {
      for await (const chunk of chunks(up.body)) {
        watcher?.push(chunk);
        if (patch) overlay(chunk, at, patch);
        at += chunk.length;
        tries = 0;
        if (!res.write(chunk)) await once(res, 'drain', { signal: ac.signal });
      }
      if (!end || at >= end) return res.end();
    } catch {
      if (!end) break;
    }
    // Cut before the end: asks for the rest.
    up = null;
    while (!up && !ac.signal.aborted && tries++ < RESUMES) {
      await new Promise((r) => setTimeout(r, 300 * tries));
      up = await open(`bytes=${at}-${end - 1}`).catch(() => null);
      if (up && !(up.status === 206 && up.headers.get('content-range')?.startsWith(`bytes ${at}-`))) {
        up.body?.cancel().catch(() => {});
        up = null;
      }
    }
  }
  res.destroy();
}

/** Buffers from a response; throws when it goes silent. */
async function* chunks(body) {
  const reader = body.getReader();
  try {
    for (;;) {
      let timer;
      const silence = new Promise((_, no) => (timer = setTimeout(() => no(new Error('silence')), SILENCE)));
      const { done, value } = await Promise.race([reader.read(), silence]).finally(() => clearTimeout(timer));
      if (done) return;
      yield Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/** Replaces the part of `chunk` (at `at` in the file) covered by `patch`. */
function overlay(chunk, at, { from, bytes }) {
  const a = Math.max(at, from);
  const b = Math.min(at + chunk.length, from + bytes.length);
  if (a < b) bytes.copy(chunk, a - at, a - from, b - from);
}

const json = (res, data) => {
  res.setHeader('content-type', 'application/json');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(data));
};

async function sendInfo(res, target, open) {
  const read = async (from, to) => {
    const r = await open(`bytes=${from}-${to - 1}`);
    // A server without ranges sends the whole film: only its beginning can be read.
    if (r.status !== 206 && (from || r.status !== 200)) {
      r.body?.cancel().catch(() => {});
      throw new Error('range');
    }
    const parts = [];
    let size = 0;
    for await (const c of chunks(r.body)) {
      parts.push(c);
      if ((size += c.length) >= to - from) break;
    }
    return Buffer.concat(parts).subarray(0, to - from);
  };
  const media = await describe(target, read).catch(() => null);
  if (!res.destroyed) json(res, media ? summary(media) : { audio: [], subs: [] });
}

async function sendCues(res, target, id) {
  const media = await recall(target)?.catch(() => null);
  const track = media?.tracks.find((t) => t.kind === 'sub' && t.id === id);
  json(res, track ? [...track.cues.values()] : []);
}
