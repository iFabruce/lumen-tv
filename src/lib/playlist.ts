import { translate } from './i18n';
import { clearCache, loadImport, saveImport } from './cache';
import { Xtream, proxied, type Category, type LiveStream } from './xtream';
import type { Account } from './storage';

interface Channel extends LiveStream {
  url: string;
}

export function httpUrl(value: string, base?: string) {
  try {
    const url = new URL(value, base);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    // Local playlists can only reference absolute web URLs.
  }
  return '';
}

// Keep favorites stable when a provider reorders channels or rotates a signed URL.
function channelId(key: string) {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) hash = Math.imul(hash ^ key.charCodeAt(i), 16777619);
  return (hash & 0x7fffffff) || 1;
}

export function parsePlaylist(text: string, base?: string): Channel[] {
  const lines = text.trim().split(/\r\n?|\n/);
  const invalid = () => new Error(translate('Aucune chaîne HTTP ou HTTPS dans cette liste.', 'No HTTP or HTTPS channels found in this playlist.'));
  if (lines[0].startsWith('<') || text.includes('\0')) throw invalid();
  if (lines.some((line) => /^#EXT-X-(STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|PART):/i.test(line))) {
    if (!base) throw new Error(translate('Pour une diffusion HLS, utilisez son URL.', 'For an HLS stream, enter its URL.'));
    return [{ id: 1, name: new URL(base).hostname, url: base, hls: true, icon: '', num: 1, cat: '', archive: 0 }];
  }

  const channels: Channel[] = [];
  const ids = new Set<number>();
  let meta: Record<string, string> = {};
  let title = '';
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#EXTINF:/i.test(line)) {
      meta = {};
      const header = /^(?:[^",]|"[^"]*")*/.exec(line)![0];
      title = line.slice(header.length + 1).trim();
      for (const match of header.matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|([^\s]+))/g)) {
        meta[match[1].toLowerCase()] = (match[2] ?? match[3]).trim();
      }
      continue;
    }
    if (/^#EXTGRP:/i.test(line)) meta['group-title'] = line.slice(8).trim();
    if (line.startsWith('#')) continue;
    const url = /^(?:[^\s<>]+)$/.test(line) ? httpUrl(line, base) : '';
    if (url && (title || meta['tvg-name'] || /^https?:\/\//i.test(line))) {
      const requested = Number(meta['tvg-chno']);
      const num = Number.isSafeInteger(requested) && requested > 0 ? requested : channels.length + 1;
      const name = title || meta['tvg-name'] || new URL(url).hostname + ' ' + num;
      const cat = meta['group-title'] || '';
      const identity = meta['tvg-id'] || cat + '|' + name;
      let id = channelId(identity);
      if (ids.has(id)) id = channelId(identity + '|' + new URL(url).pathname);
      while (ids.has(id)) id = (id % 0x7fffffff) + 1;
      ids.add(id);
      const hls = /[?&](output|format)=(m3u8|hls)(&|$)/i.test(url);
      channels.push({ id, num, name, cat, url, hls, icon: meta['tvg-logo'] ? httpUrl(meta['tvg-logo'], base) : '', archive: 0 });
    }
    title = '';
    meta = {};
  }
  if (!channels.length) throw invalid();
  return channels;
}

const MAX_SIZE = 32 * 1024 * 1024;
const tooLarge = () => new Error(translate('Fichier trop volumineux (32 Mo maximum).', 'File too large (32 MB maximum).'));

// Enforce the byte limit even when a playlist is compressed or sent in chunks.
async function readPlaylist(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) {
    const blob = await response.blob();
    if (blob.size > MAX_SIZE) throw tooLarge();
    return blob.text();
  }
  const decoder = new TextDecoder();
  let size = 0;
  const parts: string[] = [];
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_SIZE) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    parts.push(decoder.decode(value, { stream: true }));
  }
  return parts.join('') + decoder.decode();
}

async function download(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(proxied(url) + '&playlist=1', { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    if (Number(response.headers.get('content-length')) > MAX_SIZE) {
      controller.abort();
      throw tooLarge();
    }
    const text = await readPlaylist(response);
    return parsePlaylist(text, response.headers.get('X-Playlist-Base') || url);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('HTTP ')) {
      throw new Error(translate('Liste inaccessible', 'Could not load playlist') + ' (' + error.message + ')');
    }
    if (error instanceof TypeError || (error instanceof Error && error.name === 'AbortError')) throw new Error(translate('Liste inaccessible', 'Could not load playlist'));
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function importPlaylist(account: Account, file?: File) {
  if (file && file.size > MAX_SIZE) throw tooLarge();
  const channels = file ? parsePlaylist(await file.text()) : await download(account.server);
  await saveImport(account.id, channels);
}

export abstract class LiveOnly extends Xtream {
  override async auth() { return {}; }
  override async shortEpg() { return []; }
  override async movies() { return []; }
  override async shows() { return []; }
  override async vodCategories() { return []; }
  override async seriesCategories() { return []; }
}

export class Playlist extends LiveOnly {
  private catalog?: Promise<Channel[]>;
  private urls = new Map<number, string>();

  override liveStreams() {
    return this.catalog ??= this.load().catch((error) => {
      this.catalog = undefined;
      throw error;
    });
  }

  private async load() {
    const saved = await loadImport<Channel[]>(this.acc.id);
    let channels = saved?.channels;
    if (this.acc.source === 'url' && (!saved || Date.now() - saved.time >= 6 * 3600e3)) {
      try {
        channels = await download(this.acc.server);
        await saveImport(this.acc.id, channels);
      } catch (error) {
        if (!channels) throw error;
      }
    }
    if (!channels) throw new Error(translate('Importez à nouveau le fichier M3U sur cet appareil.', 'Import the M3U file again on this device.'));
    this.urls = new Map(channels.map((c) => [c.id, c.url]));
    return channels;
  }

  override async liveCategories(): Promise<Category[]> {
    const groups = new Set((await this.liveStreams()).map((c) => c.cat).filter(Boolean));
    return Array.from(groups, (name) => ({ id: name, name }));
  }

  override liveUrl(id: number) {
    return this.urls.get(id) ?? '';
  }

  override async refresh() {
    if (this.acc.source === 'url') await importPlaylist(this.acc);
    this.catalog = undefined;
    await clearCache(this.acc.id + ':');
  }
}
