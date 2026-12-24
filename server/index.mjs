// Production server: serves the built app (dist/) and the /proxy route.
// Listens on 127.0.0.1 only: the proxy must never be reachable from the network.
import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { handleProxy } from './proxy.mjs';
import { allowed, handleAccounts } from './accounts.mjs';

const DIST = resolve(import.meta.dirname, '..', 'dist');
const PORT = Number(process.env.PORT) || 5174;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
};

if (!existsSync(join(DIST, 'index.html'))) {
  console.error('dist/ introuvable : lancez d’abord "npm run build".');
  process.exit(1);
}

export const server = http
  .createServer((req, res) => {
    if (req.url.startsWith('/proxy')) {
      // Other websites must not use this computer as a relay.
      if (allowed(req)) return handleProxy(req, res);
      res.statusCode = 403;
      return res.end();
    }
    if (req.url.startsWith('/api/accounts')) return handleAccounts(req, res);
    const path = decodeURIComponent(req.url.split('?')[0]);
    let file = normalize(join(DIST, path));
    if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
    const ext = extname(file);
    res.setHeader('content-type', TYPES[ext] || 'application/octet-stream');
    if (file.includes(`${join(DIST, 'assets')}`)) res.setHeader('cache-control', 'public, max-age=31536000, immutable');
    createReadStream(file).pipe(res);
  })
  .listen(PORT, '127.0.0.1', () => {
    console.log(`\n  Lumen IPTV prêt sur  http://127.0.0.1:${PORT}\n`);
  });
