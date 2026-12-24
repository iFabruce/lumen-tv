// Local proxy for Xtream servers: removes CORS limits, follows redirects,
// passes Range through (VOD seeking) and rewrites HLS playlists so every
// segment also goes through the proxy. The upstream connection is closed as
// soon as the player lets go, so a zap never keeps two connections open.
import { Readable } from 'node:stream';

const UA = 'VLC/3.0.20 LibVLC/3.0.20';
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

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

  const target = new URL(req.url, 'http://local').searchParams.get('url');
  if (!target || !/^https?:\/\//i.test(target)) {
    res.statusCode = 400;
    return res.end('Paramètre url invalide');
  }

  const ac = new AbortController();
  res.on('close', () => ac.abort());

  const headers = { 'user-agent': UA, accept: '*/*', 'accept-encoding': 'identity' };
  if (req.headers.range) headers.range = req.headers.range;

  let up;
  try {
    up = await fetch(target, { headers, signal: ac.signal, redirect: 'follow' });
  } catch (err) {
    if (!ac.signal.aborted && !res.headersSent) {
      res.statusCode = 502;
      res.end('Serveur injoignable : ' + (err?.cause?.code || err?.message || 'erreur'));
    }
    return;
  }

  const type = up.headers.get('content-type') || '';
  const finalPath = new URL(up.url).pathname.toLowerCase();
  const isPlaylist = /mpegurl/i.test(type) || finalPath.endsWith('.m3u8') || finalPath.endsWith('.m3u');

  if (isPlaylist && up.ok) {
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
  Readable.fromWeb(up.body)
    .on('error', () => res.destroy())
    .pipe(res);
}
