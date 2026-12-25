// Languages and subtitles of MKV and MP4 films. Browsers play the first audio
// track and ignore subtitles, so the relay puts the chosen track first and reads
// the subtitles as the film goes by: no extra connection to the provider.
import { inflateSync } from 'node:zlib';

const HEAD = 512 * 1024;
const MAX_TABLE = 32e6; // index of a very long film
const KEPT = 12;

/** url -> Promise<Media|null> */
const known = new Map();

/** `read(from, to)` returns those bytes of the file (to excluded). */
export function describe(url, read) {
  let m = known.get(url);
  if (m) known.delete(url);
  else {
    m = parse(read);
    // A failure is not remembered: the next attempt may work.
    m.catch(() => known.delete(url));
  }
  known.set(url, m);
  while (known.size > KEPT) known.delete(known.keys().next().value);
  return m;
}
export const recall = (url) => known.get(url);

async function parse(read) {
  const head = await read(0, HEAD);
  if (head.length > 12 && head.readUInt32BE(0) === 0x1a45dfa3) return parseMkv(head, read);
  if (head.length > 12 && head.toString('latin1', 4, 8) === 'ftyp') return parseMp4(head, read);
  return null;
}

/**
 * The part of the file listing the audio tracks, as it would be with track `id`
 * first and marked as the default one. Its size does not change, nor the rest.
 */
export function arrange(media, id) {
  const tracks = media.tracks.filter((t) => t.kind === 'audio');
  const wanted = tracks.find((t) => t.id === id);
  if (!wanted || wanted === tracks[0]) return null;
  const table = Buffer.from(media.table);
  for (const t of tracks) if (t.flag) table[t.flag - media.base] = t === wanted ? table[t.flag - media.base] | 1 : table[t.flag - media.base] & ~1;
  const last = tracks.at(-1);
  const from = tracks[0].at - media.base;
  const at = wanted.at - media.base;
  const next = at + wanted.size;
  return { from: tracks[0].at, bytes: Buffer.concat([table.subarray(at, next), table.subarray(from, at), table.subarray(next, last.at + last.size - media.base)]) };
}

export const summary = (media) => {
  const of = (kind) => media.tracks.filter((t) => t.kind === kind).map(({ id, lang, title, codec }) => ({ id, lang, title, codec }));
  return { audio: of('audio'), subs: of('sub') };
};

const clean = (s) =>
  s
    .replace(/\{[^}]*\}/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\\[Nn]/g, '\n')
    .replace(/\\h/g, ' ')
    .replace(/\r/g, '')
    .replace(/\0/g, '')
    .trim();

function addCue(track, start, end, text) {
  const t = clean(text);
  const key = `${Math.round(start * 1000)}|${t}`;
  if (!t || track.cues.has(key)) return null;
  const cue = { start, end, text: t };
  track.cues.set(key, cue);
  return cue;
}

// ---- Matroska ---------------------------------------------------------------

/** Element at `o`, or null when its header is not entirely there. Size -1: unknown. */
function element(b, o) {
  if (o >= b.length || !b[o]) return null;
  const n = Math.clz32(b[o]) - 23;
  const p = o + n;
  if (n > 4 || p >= b.length || !b[p]) return null;
  const m = Math.clz32(b[p]) - 23;
  if (p + m > b.length) return null;
  let size = b[p] & (0xff >> m);
  let open = size === 0xff >> m;
  for (let i = 1; i < m; i++) {
    size = size * 256 + b[p + i];
    open &&= b[p + i] === 0xff;
  }
  return { id: b.readUIntBE(o, n), data: p + m, size: open ? -1 : size };
}
const uint = (b) => (b.length && b.length <= 6 ? b.readUIntBE(0, b.length) : 0);
function* children(b) {
  for (let o = 0; o < b.length; ) {
    const e = element(b, o);
    if (!e || e.size < 0) return;
    yield { id: e.id, at: o, size: e.data - o + e.size, data: b.subarray(e.data, e.data + e.size) };
    o = e.data + e.size;
  }
}

async function parseMkv(head, read) {
  const top = element(head, 0);
  const seg = element(head, top.data + top.size);
  if (seg?.id !== 0x18538067) return null;
  let scale = 1e6;
  let where = 0;
  let base = -1;
  let table = null;
  for (let o = seg.data; o < head.length; ) {
    const e = element(head, o);
    if (!e || e.id === 0x1f43b675) break;
    const data = head.subarray(e.data, e.data + e.size);
    if (e.id === 0x1549a966) for (const c of children(data)) if (c.id === 0x2ad7b1) scale = uint(c.data);
    if (e.id === 0x114d9b74)
      for (const s of children(data)) {
        const f = Object.fromEntries([...children(s.data)].map((c) => [c.id, uint(c.data)]));
        if (f[0x53ab] === 0x1654ae6b) where = seg.data + f[0x53ac];
      }
    if (e.id === 0x1654ae6b) {
      base = e.data;
      table = data.length === e.size ? data : await read(base, base + e.size);
      break;
    }
    o = e.data + e.size;
  }
  if (!table && where) {
    const e = element(await read(where, where + 16), 0);
    if (e?.id !== 0x1654ae6b || e.size > MAX_TABLE) return null;
    base = where + e.data;
    table = await read(base, base + e.size);
  }
  if (!table) return null;

  const tracks = [];
  for (const t of children(table)) {
    if (t.id !== 0xae) continue;
    const f = {};
    let flag = 0;
    for (const c of children(t.data)) {
      f[c.id] = c.data;
      // "Default track": last byte of the element.
      if (c.id === 0x88) flag = base + t.at + (t.size - t.data.length) + c.at + c.size - 1;
    }
    const codec = f[0x86]?.toString('latin1') ?? '';
    const type = uint(f[0x83] ?? []);
    const text = /^S_TEXT\/(UTF8|ASS|SSA)/.test(codec);
    if (type !== 2 && !(type === 17 && text)) continue;
    const track = {
      kind: type === 2 ? 'audio' : 'sub',
      id: String(uint(f[0xd7] ?? [])),
      // Without a language, Matroska means English; the newer field wins.
      lang: (f[0x22b59d] ?? f[0x22b59c])?.toString('latin1').replace(/\0/g, '') ?? 'eng',
      title: f[0x536e]?.toString('utf8') ?? '',
      codec,
      at: base + t.at,
      size: t.size,
      flag,
      cues: new Map(),
      ass: /ASS|SSA/.test(codec),
      unpack: (d) => d,
    };
    for (const all of children(f[0x6d80] ?? Buffer.alloc(0)))
      for (const one of children(all.data))
        if (one.id === 0x5034) {
          const c = Object.fromEntries([...children(one.data)].map((x) => [x.id, x.data]));
          const algo = uint(c[0x4254] ?? []);
          if (algo === 0) track.unpack = (d) => inflateSync(d);
          else if (algo === 3) track.unpack = (d) => Buffer.concat([c[0x4255] ?? Buffer.alloc(0), d]);
        }
    tracks.push(track);
  }
  return { type: 'mkv', base, table, tracks, scale: scale / 1e9 };
}

const OPEN = new Set([0x18538067, 0x1f43b675, 0xa0]); // segment, cluster, block group
const CLUSTER = Buffer.from([0x1f, 0x43, 0xb6, 0x75]);

/** Reads the subtitles in a stretch of the file, from wherever it starts. */
class MkvWatcher {
  constructor(media, at) {
    this.media = media;
    this.subs = new Map(media.tracks.filter((t) => t.kind === 'sub').map((t) => [Number(t.id), t]));
    this.rest = Buffer.alloc(0);
    this.skip = 0;
    this.lost = at > 0;
    this.time = 0;
    this.cue = null;
  }

  push(chunk) {
    if (this.skip >= chunk.length) {
      this.skip -= chunk.length;
      return;
    }
    const b = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    let o = this.skip;
    this.skip = 0;
    for (;;) {
      if (this.lost) {
        const at = b.indexOf(CLUSTER, o);
        if (at < 0) {
          o = Math.max(o, b.length - 3);
          break;
        }
        o = at;
        if (b.length < o + 14) break;
        const e = element(b, o);
        // Timestamp, position, previous size, CRC or void: a real cluster, not a coincidence.
        if (!e || ![0xe7, 0xa7, 0xab, 0xbf, 0xec].includes(b[e.data])) {
          o += 4;
          continue;
        }
        this.lost = false;
      }
      if (b.length - o < 12) break;
      const e = element(b, o);
      if (!e) {
        this.lost = true;
        o++;
        continue;
      }
      if (OPEN.has(e.id)) {
        o = e.data;
        this.cue = null;
        continue;
      }
      if (e.size < 0) {
        this.lost = true;
        o = e.data;
        continue;
      }
      const small = e.id === 0xe7 || e.id === 0x9b;
      const block = e.id === 0xa1 || e.id === 0xa3;
      if (block && b.length < e.data + 4) break;
      const track = block && b[e.data] & 0x80 ? this.subs.get(b[e.data] & 0x7f) : null;
      if ((small || track) && e.size < 1e6) {
        if (b.length < e.data + e.size) break;
        this.take(e.id, b.subarray(e.data, e.data + e.size), track);
      }
      o = e.data + e.size;
      if (o > b.length) {
        this.skip = o - b.length;
        o = b.length;
        break;
      }
    }
    this.rest = Buffer.from(b.subarray(o));
  }

  take(id, d, track) {
    const { scale } = this.media;
    if (id === 0xe7) this.time = uint(d);
    else if (id === 0x9b) {
      if (this.cue) this.cue.end = this.cue.start + uint(d) * scale;
    } else {
      const start = (this.time + d.readInt16BE(1)) * scale;
      try {
        let text = track.unpack(d.subarray(4)).toString('utf8');
        if (track.ass) text = text.split(',').slice(8).join(',');
        this.cue = addCue(track, start, start + 4, text);
      } catch {
        this.cue = null; // damaged
      }
    }
  }
}

// ---- MP4 --------------------------------------------------------------------

function* boxes(b, from = 0, to = b.length) {
  for (let o = from; o + 8 <= to; ) {
    let size = b.readUInt32BE(o);
    let data = o + 8;
    if (size === 1) {
      if (o + 16 > to) return;
      size = Number(b.readBigUInt64BE(o + 8));
      data += 8;
    } else if (!size) size = to - o;
    if (size < 8) return;
    yield { type: b.toString('latin1', o + 4, o + 8), at: o, size, data, end: o + size };
    o += size;
  }
}
const find = (b, box, ...path) => path.reduce((x, type) => x && [...boxes(b, x.data, x.end)].find((c) => c.type === type), box);

async function parseMp4(head, read) {
  // The index is either right at the start or after the pictures.
  let at = 0;
  let table = null;
  for (let hops = 0; hops < 12 && !table; hops++) {
    const h = at + 16 <= head.length ? head.subarray(at, at + 16) : await read(at, at + 16);
    const [box] = h.length === 16 ? boxes(h, 0, 16) : [];
    if (!box) return null;
    if (box.type === 'moov') {
      if (box.size > MAX_TABLE) return null;
      table = at + box.size <= head.length ? head.subarray(at, at + box.size) : await read(at, at + box.size);
    } else at += box.size;
  }
  if (!table) return null;
  const [moov] = boxes(table);
  const tracks = [];
  for (const trak of boxes(table, moov.data, Math.min(moov.end, table.length))) {
    if (trak.type !== 'trak') continue;
    const mdia = find(table, trak, 'mdia');
    const hdlr = find(table, mdia, 'hdlr');
    const mdhd = find(table, mdia, 'mdhd');
    const tkhd = find(table, trak, 'tkhd');
    const stbl = find(table, mdia, 'minf', 'stbl');
    const stsd = find(table, stbl, 'stsd');
    if (!hdlr || !mdhd || !tkhd || !stsd) continue;
    const handler = table.toString('latin1', hdlr.data + 8, hdlr.data + 12);
    const codec = table.toString('latin1', stsd.data + 12, stsd.data + 16);
    const sub = codec === 'tx3g';
    if (handler !== 'soun' && !sub) continue;
    const long = table[mdhd.data] === 1;
    const l = table.readUInt16BE(mdhd.data + (long ? 32 : 20));
    const track = {
      kind: sub ? 'sub' : 'audio',
      id: String(table.readUInt32BE(tkhd.data + (table[tkhd.data] === 1 ? 20 : 12))),
      lang: String.fromCharCode(...[10, 5, 0].map((s) => ((l >> s) & 31) + 0x60)),
      title: '',
      codec,
      at: at + trak.at,
      size: trak.size,
      flag: at + tkhd.data + 3, // "track enabled"
      cues: new Map(),
    };
    if (sub) track.samples = samples(table, stbl, table.readUInt32BE(mdhd.data + (long ? 20 : 12)));
    tracks.push(track);
  }
  return { type: 'mp4', base: at, table, tracks };
}

/** Where each subtitle is in the file, and when it shows. */
function samples(b, stbl, scale) {
  const get = (type) => find(b, stbl, type)?.data;
  const [stts, stsc, stsz, co] = [get('stts'), get('stsc'), get('stsz'), get('stco') ?? get('co64')];
  if (!stts || !stsc || !stsz || !co) return [];
  const wide = !get('stco');
  const u = (o) => b.readUInt32BE(o);
  const out = [];
  const fixed = u(stsz + 4);
  const count = u(stsz + 8);
  let run = 0;
  for (let c = 0, i = 0; c < u(co + 4) && i < count; c++) {
    while (run + 1 < u(stsc + 4) && u(stsc + 8 + (run + 1) * 12) <= c + 1) run++;
    let at = wide ? Number(b.readBigUInt64BE(co + 8 + c * 8)) : u(co + 8 + c * 4);
    for (let k = u(stsc + 12 + run * 12); k > 0 && i < count; k--, i++) {
      const size = fixed || u(stsz + 12 + i * 4);
      out.push({ at, size, start: 0, end: 0 });
      at += size;
    }
  }
  let t = 0;
  let i = 0;
  for (let e = 0; e < u(stts + 4); e++)
    for (let n = u(stts + 8 + e * 8); n > 0 && i < out.length; n--, i++) {
      out[i].start = t / scale;
      t += u(stts + 12 + e * 8);
      out[i].end = t / scale;
    }
  return out.filter((s) => s.size > 2 && s.size < 1e5).sort((x, y) => x.at - y.at);
}

class Mp4Watcher {
  constructor(media, at) {
    this.at = at;
    this.lists = media.tracks
      .filter((t) => t.kind === 'sub')
      .map((track) => {
        const i = track.samples.findIndex((s) => s.at >= at);
        return { track, i: i < 0 ? track.samples.length : i, part: null };
      });
  }

  push(chunk) {
    const end = this.at + chunk.length;
    for (const l of this.lists) {
      for (let s; (s = l.track.samples[l.i]) && s.at < end; l.i++) {
        const piece = chunk.subarray(Math.max(0, s.at - this.at), s.at + s.size - this.at);
        l.part = l.part ? Buffer.concat([l.part, piece]) : Buffer.from(piece);
        if (l.part.length < s.size) break; // continues in the next chunk
        addCue(l.track, s.start, s.end, l.part.toString('utf8', 2, 2 + l.part.readUInt16BE(0)));
        l.part = null;
      }
    }
    this.at = end;
  }
}

/** Null when the film has no text subtitles. */
export function watch(media, at) {
  if (!media.tracks.some((t) => t.kind === 'sub')) return null;
  return media.type === 'mkv' ? new MkvWatcher(media, at) : new Mp4Watcher(media, at);
}
