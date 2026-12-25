// MPEG-TS: lists the languages and subtitles of a channel, and leaves only the
// chosen language visible. The web engines always play the first audio they see.
import type { Track } from './tracks';

const SYNC = 0x47;
export const PACKET = 188;
const CLOCK = 90000;
/** 33-bit clock, in seconds. */
export const PTS_WRAP = 2 ** 33 / CLOCK;

const canPlay = (codec: string) => !!window.MediaSource?.isTypeSupported(`audio/mp4; codecs="${codec}"`);
const pidAt = (b: Uint8Array, o: number) => ((b[o] & 0x1f) << 8) | b[o + 1];

/** Time in seconds written at `o` in a PES header. */
const stamp = (b: Uint8Array, o: number) =>
  ((b[o] & 0x0e) * 2 ** 29 + (b[o + 1] << 22) + ((b[o + 2] & 0xfe) << 14) + (b[o + 3] << 7) + (b[o + 4] >> 1)) / CLOCK;

function restamp(b: Uint8Array, o: number, less: number) {
  const t = ((Math.round((stamp(b, o) - less) * CLOCK) % 2 ** 33) + 2 ** 33) % 2 ** 33;
  b[o] = (b[o] & 0xf1) | (Math.floor(t / 2 ** 30) << 1);
  b[o + 1] = (t >>> 22) & 0xff;
  b[o + 2] = ((t >>> 14) & 0xfe) | 1;
  b[o + 3] = (t >>> 7) & 0xff;
  b[o + 4] = ((t << 1) & 0xfe) | 1;
}

export interface TsTracks {
  audio: Track[];
  subs: Track[];
}
interface Options {
  /** Which audio to keep; undefined: the first one. */
  pick(audio: Track[]): string | undefined;
  onTracks(t: TsTracks): void;
  /** Subtitle data, with its clock in seconds. Not collected when absent. */
  onSub?(pid: string, pts: number, data: Uint8Array): void;
}

/** Splits any byte stream into whole, aligned packets. */
export function align(rest: Uint8Array, chunk: Uint8Array) {
  const all = new Uint8Array(rest.length + chunk.length);
  all.set(rest);
  all.set(chunk, rest.length);
  let from = 0;
  while (from < all.length && !(all[from] === SYNC && (from + PACKET >= all.length || all[from + PACKET] === SYNC))) from++;
  const to = from + Math.floor((all.length - from) / PACKET) * PACKET;
  return { packets: all.subarray(from, to), rest: all.slice(to) };
}

export class TsFilter {
  private rest = new Uint8Array(0);
  private pmtPid = -1;
  private table: Uint8Array[] = []; // packets of the table being received
  private subs = new Map<number, { parts: Uint8Array[] }>();
  private seen = '';
  private lastVideo = -1;
  private jumped = false;
  private skipUntil = 0;
  /** Seconds missing between two connections, taken off every later time. */
  private shift = 0;

  constructor(private o: Options) {}

  /** After a cut: whatever was half received is lost. `jump`: the stream does not follow on exactly. */
  reset(jump = false) {
    if (jump && this.lastVideo >= 0) {
      this.jumped = true;
      this.skipUntil = Date.now() + 6000;
    }
    this.rest = new Uint8Array(0);
    this.table = [];
    this.subs.forEach((s) => (s.parts = []));
  }

  push(chunk: Uint8Array): Uint8Array {
    const { packets, rest } = align(this.rest, chunk);
    this.rest = rest;
    const out = new Uint8Array(packets.length + this.table.length * PACKET);
    let n = 0;
    const emit = (p: Uint8Array) => {
      out.set(p, n);
      n += PACKET;
    };
    for (let o = 0; o < packets.length; o += PACKET) {
      const p = packets.subarray(o, o + PACKET);
      if (p[0] !== SYNC) continue;
      const pid = pidAt(p, 1);
      if (pid === this.pmtPid) {
        // Held back until complete: its beginning cannot be changed once sent.
        if (p[1] & 0x40) this.table = [];
        this.table.push(p.slice());
        if (this.rewrite()) {
          this.table.forEach(emit);
          this.table = [];
        }
        continue;
      }
      if (pid === 0) this.readPat(p);
      else if (this.o.onSub && this.subs.has(pid)) this.collect(pid, p);
      // Data was lost: nothing can be decoded before the next complete picture.
      if (this.skipUntil && pid !== 0) {
        if (!this.isKey(p) && Date.now() < this.skipUntil) continue;
        this.skipUntil = 0;
      }
      if (p[1] & 0x40) this.clock(p);
      emit(p);
    }
    return out.subarray(0, n);
  }

  /** Subtitles still waiting for the packet that would have ended them. */
  flush() {
    for (const pid of this.subs.keys()) this.endSub(pid);
  }

  private clock(p: Uint8Array) {
    const o = this.body(p);
    // Audio, video, or private data (subtitles) with a time.
    if (o + 19 > PACKET || p[o] || p[o + 1] || p[o + 2] !== 1 || !(p[o + 7] & 0x80) || (p[o + 3] < 0xc0 && p[o + 3] !== 0xbd) || p[o + 3] > 0xef) return;
    const both = p[o + 7] & 0x40;
    if (p[o + 3] >> 4 === 0xe) {
      const t = stamp(p, both ? o + 14 : o + 9);
      if (this.jumped) this.shift += t - this.lastVideo - 0.04;
      this.jumped = false;
      this.lastVideo = t;
    }
    // Otherwise the engine would show the last picture for as long as the hole.
    if (!this.shift) return;
    restamp(p, o + 9, this.shift);
    if (both) restamp(p, o + 14, this.shift);
  }

  private isKey(p: Uint8Array) {
    const o = this.body(p);
    return !!(p[1] & 0x40 && p[3] & 0x20 && p[4] && p[5] & 0x40 && p[o + 3] >> 4 === 0xe);
  }

  private body(p: Uint8Array) {
    const field = (p[3] >> 4) & 3;
    return !(field & 1) ? PACKET : field === 3 ? Math.min(PACKET, 5 + p[4]) : 4;
  }

  private readPat(p: Uint8Array) {
    if (!(p[1] & 0x40)) return;
    let o = this.body(p);
    o += 1 + p[o];
    const end = Math.min(PACKET, o + 3 + (((p[o + 1] & 0x0f) << 8) | p[o + 2]) - 4);
    for (o += 8; o + 4 <= end; o += 4) {
      if ((p[o] << 8) | p[o + 1]) {
        this.pmtPid = pidAt(p, o + 2);
        return;
      }
    }
  }

  /** False while the table is incomplete. */
  private rewrite(): boolean {
    // Section bytes with their place in the packets, so that they can be changed there.
    const at: [Uint8Array, number][] = [];
    this.table.forEach((p, i) => {
      let o = this.body(p);
      if (i === 0) o += 1 + p[o];
      for (; o < PACKET; o++) at.push([p, o]);
    });
    const byte = (i: number) => at[i][0][at[i][1]];
    if (at.length < 12) return false;
    const end = 3 + (((byte(1) & 0x0f) << 8) | byte(2)) - 4;
    if (at.length < end) return false;
    if (byte(0) !== 2) return true;

    const audio: (Track & { type: number })[] = [];
    const subs: Track[] = [];
    for (let i = 12 + (((byte(10) & 0x0f) << 8) | byte(11)); i + 5 <= end; ) {
      const type = byte(i);
      const pid = ((byte(i + 1) & 0x1f) << 8) | byte(i + 2);
      const next = i + 5 + (((byte(i + 3) & 0x0f) << 8) | byte(i + 4));
      let lang = '';
      let codec = type === 0x81 ? 'ac-3' : type === 0x87 ? 'ec-3' : '';
      let isAudio = [0x03, 0x04, 0x0f, 0x11, 0x81, 0x87].includes(type);
      let described = false;
      let sub = false;
      for (let d = i + 5; d + 2 <= next && d + 2 <= end; d += 2 + byte(d + 1)) {
        const tag = byte(d);
        const len = byte(d + 1);
        const code = (k: number) => String.fromCharCode(byte(d + k), byte(d + k + 1), byte(d + k + 2));
        if (tag === 0x0a && len >= 4) {
          lang = code(2);
          described = byte(d + 5) === 3;
        } else if (tag === 0x59 && len >= 8 && type === 6) {
          sub = true;
          lang = code(2);
        } else if ((tag === 0x6a || tag === 0x7a) && type === 6) {
          isAudio = true;
          codec = 'dvb'; // not recognised by the web engines
        }
      }
      if (isAudio) audio.push({ id: String(pid), lang, described, playable: codec === '' || (codec !== 'dvb' && canPlay(codec)), type: i });
      if (sub) subs.push({ id: String(pid), lang, playable: true });
      i = next;
    }

    const tracks = { audio: audio.map(({ type: _, ...t }) => t), subs };
    const key = JSON.stringify(tracks);
    if (key !== this.seen) {
      this.seen = key;
      this.subs = new Map(subs.map((s) => [Number(s.id), { parts: [] }]));
      this.o.onTracks(tracks);
    }
    const keep = this.o.pick(tracks.audio);
    // "Private sections" (5): ignored by the engines, and the table keeps its length.
    if (keep && audio.some((a) => a.id === keep))
      for (const a of audio) if (a.id !== keep) at[a.type][0][at[a.type][1]] = 5;
    return true;
  }

  private collect(pid: number, p: Uint8Array) {
    const s = this.subs.get(pid)!;
    if (p[1] & 0x40) {
      this.endSub(pid);
      s.parts = [];
    } else if (!s.parts.length) return; // joined in the middle
    s.parts.push(p.slice(this.body(p)));
    const size = (s.parts[0][4] << 8) | s.parts[0][5];
    if (size && s.parts.reduce((n, x) => n + x.length, 0) >= size + 6) this.endSub(pid);
  }

  private endSub(pid: number) {
    const s = this.subs.get(pid)!;
    if (!s.parts.length) return;
    const pes = new Uint8Array(s.parts.reduce((n, x) => n + x.length, 0));
    let n = 0;
    for (const x of s.parts) {
      pes.set(x, n);
      n += x.length;
    }
    s.parts = [];
    if (pes[0] || pes[1] || pes[2] !== 1 || !(pes[7] & 0x80)) return;
    this.o.onSub!(String(pid), stamp(pes, 9), pes.slice(9 + pes[8]));
  }
}
