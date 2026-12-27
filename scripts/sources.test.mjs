import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

// Load the same TypeScript modules as the renderer, without provider credentials.
const vite = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, optimizeDeps: { noDiscovery: true } });
after(() => vite.close());
const { parsePlaylist } = await vite.ssrLoadModule('/src/lib/playlist.ts');
const { Portal, portalAddress } = await vite.ssrLoadModule('/src/lib/portal.ts');
const { resolveLanguage } = await vite.ssrLoadModule('/src/lib/i18n.ts');

test('playlist groups, relative links and stable IDs across refreshes', () => {
  const channel = '#EXTINF:-1 tvg-id="news" tvg-logo="/logo.png" group-title="News, local" tvg-chno="12",News, live';
  const base = 'https://example.org/catalog/index.m3u';
  const [first] = parsePlaylist(['\uFEFF#EXTM3U', channel, '../a.ts?key=one'].join('\r\n'), base);
  assert.equal(first.name, 'News, live');
  assert.equal(first.cat, 'News, local');
  assert.equal(first.icon, 'https://example.org/logo.png');
  assert.equal(first.url, 'https://example.org/a.ts?key=one');
  const updated = parsePlaylist(['#EXTM3U', 'https://example.org/b.ts', channel, '../a.ts?key=two', channel, '../b.ts'].join('\n'), base);
  assert.equal(updated[1].id, first.id);
  assert.equal(new Set(updated.map((c) => c.id)).size, 3);
});

test('distinguishes HLS from channels and ignores unsupported protocols', () => {
  const hls = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nsegment.ts';
  const url = 'https://example.org/index.m3u8?ticket=1';
  assert.deepEqual(parsePlaylist(hls, url).map((c) => c.url), [url]);
  assert.throws(() => parsePlaylist(hls));
  assert.throws(() => parsePlaylist('#EXTINF:-1,Local\nfile:///local.mp4'));
  assert.throws(() => parsePlaylist('<html>Sign in</html>', url));
});

test('the portal requires an active provider profile before requesting channels', async (t) => {
  const server = portalAddress('https://example.org/provider/c/');
  assert.equal(server, 'https://example.org/provider/portal.php');
  const portal = new Portal({ server, username: '00:11:22:33:44:55', id: 'test', name: 'test', source: 'portal', password: '' });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (input, options) => {
    const url = new URL(new URL(input, 'http://localhost').searchParams.get('url'));
    const action = url.searchParams.get('action');
    calls.push(action);
    assert.equal(options.headers['X-Portal-Mac'], portal.acc.username);
    assert.equal(options.headers['X-Portal-Token'], action === 'handshake' ? undefined : 'test-session');
    return Response.json({ js: action === 'handshake' ? { token: 'test-session' } : { id: 1, blocked: 1 } });
  });
  await assert.rejects(portal.liveStreams());
  assert.deepEqual(calls, ['handshake', 'get_profile']);
});

test('device languages support regional variants and default to English', () => {
  for (const code of ['fr-FR', 'es-MX', 'de-AT', 'it-IT', 'pt-BR', 'zh-CN', 'hi-IN', 'ar-SA', 'en-US']) {
    assert.equal(resolveLanguage(code), code.slice(0, 2));
  }
  assert.equal(resolveLanguage('ja-JP'), 'en');
});
