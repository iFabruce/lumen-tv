// Keeps a live MPEG-TS channel flowing through mpegts.js. Providers hang up or go
// silent when they are busy: the connection is made again while the player lives on
// its reserve, and the new stream is joined exactly where the old one stopped.
import type Mpegts from 'mpegts.js';
import { align, PACKET, type TsFilter } from './ts';

// No data for that long: the connection is dead. Some channels arrive in bursts
// several seconds apart: while the player has a reserve, they get more time.
const SILENCE = 4000;
const SILENCE_MAX = 15000;
const FIRST_BYTE = 10000;
const GIVE_UP = 25000; // then the player starts afresh, maybe in the other format
const JOIN_WAIT = 1000;
const JOIN_MAX = 16e6;
const TAIL = 5 * PACKET;

interface Options {
  filter: TsFilter;
  onState(reconnecting: boolean): void;
  /** Seconds the player can still go on alone. */
  reserve(): number;
}

export function liveLoader(mpegts: typeof Mpegts, { filter, onState, reserve }: Options) {
  const Base = mpegts.BaseLoader as unknown as new (name: string) => {
    _status: number;
    _needStash: boolean;
    _onDataArrival: ((chunk: ArrayBuffer, byteStart: number, received: number) => void) | null;
    _onError: ((type: string, info: { code: number; msg: string }) => void) | null;
    destroy(): void;
  };
  const S = mpegts.LoaderStatus;

  return class LiveLoader extends Base {
    private stopped = false;
    private ac: AbortController | null = null;
    private sent = 0;
    private from = 0;
    private tail = new Uint8Array(0);

    constructor() {
      super('lumen-live');
      this._needStash = true;
    }

    destroy() {
      this.abort();
      super.destroy();
    }

    abort() {
      this.stopped = true;
      this.ac?.abort();
      this._status = S.kComplete;
    }

    open(source: { url: string }, range: { from: number }) {
      this.stopped = false;
      this.from = range.from;
      this.sent = 0;
      this._status = S.kConnecting;
      void this.run(source.url);
    }

    private async run(url: string) {
      let lastData = Date.now();
      let tries = 0;
      let refused = 0;
      while (!this.stopped) {
        const opened = Date.now();
        try {
          await this.connect(url, () => (lastData = Date.now()));
        } catch (e) {
          refused = (e as { status?: number }).status ?? 0;
        }
        if (this.stopped) return;
        // Never worked: let the player try the other format at once.
        if (!this.sent || Date.now() - lastData > GIVE_UP) {
          this._status = S.kError;
          this._onError?.(refused ? mpegts.LoaderErrors.HTTP_STATUS_CODE_INVALID : mpegts.LoaderErrors.EXCEPTION, { code: refused || -1, msg: 'live' });
          return;
        }
        onState(true);
        if (Date.now() - opened > 5000) tries = 0;
        await new Promise((r) => window.setTimeout(r, Math.min(200 * 2 ** tries++, 1500)));
      }
    }

    private async connect(url: string, alive: () => void) {
      const ac = (this.ac = new AbortController());
      let last = Date.now();
      let limit = () => FIRST_BYTE;
      const timer = window.setInterval(() => Date.now() - last > limit() && ac.abort(), 250);
      try {
        const res = await fetch(url, { signal: ac.signal, cache: 'no-store' });
        if (!res.ok || !res.body) throw Object.assign(new Error('refused'), { status: res.status });
        const reader = res.body.getReader();
        let join: Joiner | null = this.tail.length ? new Joiner(this.tail) : null;
        filter.reset();
        for (;;) {
          const { done, value } = await reader.read();
          if (done || this.stopped) return;
          last = Date.now();
          limit = () => (reserve() < 0.5 ? SILENCE : SILENCE_MAX);
          alive();
          let data: Uint8Array | null = value;
          if (join) {
            data = join.push(value);
            if (!data) continue;
            if (!join.exact) filter.reset(true);
            join = null;
          }
          onState(false);
          this.send(data);
        }
      } finally {
        window.clearInterval(timer);
        ac.abort();
      }
    }

    private send(raw: Uint8Array) {
      const seen = new Uint8Array(this.tail.length + raw.length);
      seen.set(this.tail);
      seen.set(raw, this.tail.length);
      this.tail = seen.slice(-TAIL - PACKET);
      const out = filter.push(raw);
      if (!out.length) return;
      this._status = S.kBuffering;
      const start = this.from + this.sent;
      this.sent += out.length;
      // The engine keeps the whole underlying buffer: give it one of the right size.
      this._onDataArrival?.(out.slice().buffer as ArrayBuffer, start, this.sent);
    }
  };
}

/** Providers resend the last seconds on connection: skips what has already been played. */
class Joiner {
  private mark: Uint8Array;
  private held = new Uint8Array(0);
  private since = Date.now();
  exact = false;

  constructor(tail: Uint8Array) {
    const { packets } = align(new Uint8Array(0), tail);
    this.mark = packets.slice(-TAIL);
  }

  /** Null while looking. */
  push(chunk: Uint8Array): Uint8Array | null {
    const from = Math.max(0, this.held.length - this.mark.length - PACKET);
    const all = new Uint8Array(this.held.length + chunk.length);
    all.set(this.held);
    all.set(chunk, this.held.length);
    this.held = all;
    const end = this.find(from);
    if (end >= 0) {
      this.exact = true;
      return all.subarray(end);
    }
    // Another server, or no overlap: a few seconds are seen again or missed.
    return Date.now() - this.since > JOIN_WAIT || all.length > JOIN_MAX ? all : null;
  }

  private find(from: number) {
    const { held, mark } = this;
    if (!mark.length) return -1;
    outer: for (let o = from; o + mark.length <= held.length; o++) {
      if (held[o] !== 0x47) continue;
      for (let i = 0; i < mark.length; i++) if (held[o + i] !== mark[i]) continue outer;
      return o + mark.length;
    }
    return -1;
  }
}
