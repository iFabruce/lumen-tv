import { translate } from './i18n';
import { httpUrl, LiveOnly } from './playlist';
import { proxied, type LiveStream } from './xtream';

interface PortalChannel {
  id: string | number;
  number?: string;
  name: string;
  logo?: string;
  tv_genre_id?: string;
  cmd: string;
}

export function portalAddress(input: string) {
  const value = httpUrl(input.trim());
  if (!value) return '';
  const url = new URL(value);
  if (url.username || url.password) return '';
  url.hash = '';
  url.pathname = url.pathname.replace(/\/c\/?$/i, '/');
  if (!/\.php$/i.test(url.pathname)) url.pathname = url.pathname.replace(/\/?$/, '/portal.php');
  return url.href;
}

const refused = () => new Error(translate('Connexion refusée par le portail.', 'Portal refused connection.'));

// The provider supplies the registered device address. Keep the session in memory
// and request a fresh play URL only when the viewer selects a channel.
export class Portal extends LiveOnly {
  private session?: Promise<string>;
  private channels?: Promise<LiveStream[]>;
  private commands = new Map<number, string>();
  private groups = new Map<string, string>();
  private selected?: { id: number; url: string };

  private async request<T>(action: string, token = '', params: Record<string, string> = {}): Promise<T> {
    const url = new URL(this.acc.server);
    url.searchParams.set('type', action === 'handshake' || action === 'get_profile' ? 'stb' : 'itv');
    url.searchParams.set('action', action);
    url.searchParams.set('JsHttpRequest', '1-xml');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 25000);
    try {
      const response = await fetch(proxied(url.href) + '&portal=1', {
        cache: 'no-store',
        headers: { 'X-Portal-Mac': this.acc.username, ...(token && { 'X-Portal-Token': token }) },
        signal: controller.signal,
      });
      if (!response.ok) throw refused();
      const result = (await response.json()).js;
      if (!result || result.error) throw refused();
      return result;
    } catch {
      throw refused();
    } finally {
      clearTimeout(timeout);
    }
  }

  private async connect() {
    const { token } = await this.request<{ token: string }>('handshake');
    if (!token || !/^[\w.~-]+$/.test(token)) throw refused();
    const profile = await this.request<{ id?: string; blocked?: string; status?: number }>('get_profile', token);
    if (!Number(profile.id) || Number(profile.blocked) || Number(profile.status) > 0) throw refused();
    return token;
  }

  private async load() {
    const token = await (this.session ??= this.connect());
    const genres = await this.request<{ id: string; title: string }[]>('get_genres', token);
    const list = await this.request<{ data: PortalChannel[] }>('get_all_channels', token);
    if (!Array.isArray(genres)) throw refused();
    if (!Array.isArray(list.data) || !list.data.length) throw refused();
    this.groups = new Map(genres.map((g) => [String(g.id), g.title]));
    const channels: LiveStream[] = [];
    for (const c of list.data) {
      const id = Number(c.id);
      if (!Number.isSafeInteger(id) || id <= 0 || !c.cmd || this.commands.has(id)) continue;
      this.commands.set(id, c.cmd);
      channels.push({
        id, num: Number(c.number) || channels.length + 1, name: c.name || String(id),
        icon: c.logo ? httpUrl(c.logo, this.acc.server) : '', cat: String(c.tv_genre_id ?? ''), archive: 0,
      });
    }
    if (!channels.length) throw refused();
    return channels;
  }

  override liveStreams() {
    return this.channels ??= this.load().catch((error) => {
      this.session = undefined;
      this.channels = undefined;
      this.commands.clear();
      throw error;
    });
  }

  override async liveCategories() {
    await this.liveStreams();
    return Array.from(this.groups, ([id, name]) => ({ id, name }));
  }

  async prepare(id: number) {
    await this.liveStreams();
    const cmd = this.commands.get(id);
    if (!cmd) throw refused();
    const token = await (this.session ??= this.connect());
    const result = await this.request<{ cmd: string }>('create_link', token, { cmd }).catch((error) => {
      this.session = undefined;
      throw error;
    });
    const url = httpUrl(String(result.cmd || '').replace(/^(ffmpeg|auto|ffrt)\s+/i, ''));
    if (!url) throw new Error(translate('Impossible d’ouvrir la chaîne.', 'Could not open channel.'));
    this.selected = { id, url };
    return url;
  }

  override liveUrl(id: number) {
    return this.selected?.id === id ? this.selected.url : '';
  }

  override async refresh() {
    this.channels = this.session = undefined;
    this.commands.clear();
    this.selected = undefined;
    await this.liveStreams();
  }
}
