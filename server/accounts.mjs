// Saves Xtream accounts to data/accounts.json, so you log in only once,
// whatever the browser or address (localhost / 127.0.0.1, port) used.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

// The desktop app sets LUMEN_DATA: its own folder is read-only.
const FILE = resolve(process.env.LUMEN_DATA || resolve(import.meta.dirname, '..', 'data'), 'accounts.json');
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

// Only same-machine pages may read or change the file: blocks other
// websites (CSRF) and DNS-rebinding tricks.
export function allowed(req) {
  if (!LOCAL_HOST.test(req.headers.host || '')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    return LOCAL_HOST.test(new URL(origin).host);
  } catch {
    return false;
  }
}

export async function handleAccounts(req, res) {
  if (!allowed(req)) {
    res.statusCode = 403;
    return res.end();
  }
  res.setHeader('cache-control', 'no-store');

  if (req.method === 'GET') {
    res.setHeader('content-type', 'application/json');
    try {
      return res.end(await readFile(FILE, 'utf8'));
    } catch {
      return res.end('null');
    }
  }

  if (req.method === 'PUT') {
    if (!/application\/json/i.test(req.headers['content-type'] || '')) {
      res.statusCode = 415;
      return res.end();
    }
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 1e6) {
        res.statusCode = 413;
        return res.end();
      }
    }
    try {
      const data = JSON.parse(body);
      if (!data || !Array.isArray(data.list)) throw new Error();
      await mkdir(dirname(FILE), { recursive: true });
      await writeFile(FILE, JSON.stringify(data, null, 2));
      res.statusCode = 204;
    } catch {
      res.statusCode = 400;
    }
    return res.end();
  }

  res.statusCode = 405;
  res.end();
}
