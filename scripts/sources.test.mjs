import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  const direct = 'https://example.org/stream?ticket=1';
  assert.equal(parsePlaylist(hls, direct)[0].hls, true);
  const [signed] = parsePlaylist('https://example.org/feed?id=1&output=m3u8');
  assert.equal(signed.hls, true);
  assert.equal(signed.url, 'https://example.org/feed?id=1&output=m3u8');
  assert.throws(() => parsePlaylist(hls));
  assert.throws(() => parsePlaylist('#EXTM3U\n#EXTINF:-1,News\nrelative.ts'));
  assert.throws(() => parsePlaylist('https://account:secret@example.org/live.ts'));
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

test('portal refreshes the playback link on each selection and keeps credentials out of the URL', async (t) => {
  const api = new Portal({
    id: 'portal', name: 'Live TV', source: 'portal', server: 'https://example.org/portal.php',
    username: '00:11:22:33:44:55', password: '',
  });
  const links = [];
  t.mock.method(globalThis, 'fetch', async (input) => {
    assert.ok(!input.includes('session-test') && !decodeURIComponent(input).includes(api.acc.username));
    const params = new URL(new URL(input, 'http://localhost').searchParams.get('url')).searchParams;
    const action = params.get('action');
    if (action === 'create_link') {
      links.push(params.get('cmd'));
      return Response.json({ js: { cmd: 'ffmpeg https://example.org/live.m3u8?key=' + links.length } });
    }
    const actions = {
      handshake: { token: 'session-test' },
      get_profile: { id: 12, status: 0 },
      get_genres: [{ id: 2, title: 'News' }],
      get_all_channels: { data: [{ id: 30, name: 'Daily', tv_genre_id: 2, cmd: 'station30' }] },
    };
    return Response.json({ js: actions[action] });
  });
  const [groups, channels] = await Promise.all([api.liveCategories(), api.liveStreams()]);
  assert.equal(groups[0].id, channels[0].cat);
  assert.equal(links.length, 0);
  assert.equal(await api.prepare(30), 'https://example.org/live.m3u8?key=1');
  assert.equal(await api.prepare(30), 'https://example.org/live.m3u8?key=2');
  assert.deepEqual(links, ['station30', 'station30']);
});

test('language packs preserve all interpolation arguments', () => {
  const read = (code) => JSON.parse(readFileSync(new URL('../src/lib/locales/' + code + '.json', import.meta.url), 'utf8'));
  const keys = Object.keys(read('es')).sort();
  const fields = (text) => (text.match(/\{\d+\}/g) || []).sort();
  for (const lang of ['es', 'pt', 'de', 'it', 'zh', 'hi', 'ar']) {
    const messages = read(lang);
    assert.deepEqual(Object.keys(messages).sort(), keys, lang);
    for (const [label, value] of Object.entries(messages)) {
      assert.ok(value.trim(), lang + ': ' + label);
      assert.deepEqual(fields(value), fields(label), lang + ': ' + label);
    }
  }
});
