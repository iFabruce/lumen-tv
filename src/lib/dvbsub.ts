// DVB subtitles (ETSI EN 300 743): pictures sent beside the video, not text.
interface Region {
  w: number;
  h: number;
  depth: number; // 2, 4 or 8 bits
  clut: number;
  px: Uint8Array;
  objects: { id: number; x: number; y: number }[];
}
export interface SubPicture {
  /** Size of the screen the positions refer to. */
  w: number;
  h: number;
  /** Seconds it may stay on screen. */
  timeout: number;
  parts: { x: number; y: number; image: ImageData }[];
}

type Clut = Uint8ClampedArray; // 256 RGBA colours
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];

/** Colours used when the channel sends none. */
function defaultClut(depth: number): Clut {
  const c = new Uint8ClampedArray(1024);
  const set = (i: number, r: number, g: number, b: number, a = 255) => c.set([r, g, b, a], i * 4);
  if (depth === 2) {
    set(1, 255, 255, 255);
    set(2, 0, 0, 0);
    set(3, 127, 127, 127);
  } else if (depth === 4) {
    for (let i = 1; i < 16; i++) {
      const v = i < 8 ? 255 : 127;
      set(i, i & 1 ? v : 0, i & 2 ? v : 0, i & 4 ? v : 0);
    }
  } else {
    for (let i = 1; i < 256; i++) {
      if (i < 8) set(i, i & 1 ? 255 : 0, i & 2 ? 255 : 0, i & 4 ? 255 : 0, 64);
      else {
        const hi = i & 0x88;
        const [lo, up, base] = hi === 0x80 ? [43, 85, 127] : hi === 0x88 ? [43, 85, 0] : [85, 170, 0];
        const v = (l: number, u: number) => base + (i & l ? lo : 0) + (i & u ? up : 0);
        set(i, v(1, 16), v(2, 32), v(4, 64), hi === 0x08 ? 127 : 255);
      }
    }
  }
  return c;
}

export class DvbSubDecoder {
  private regions = new Map<number, Region>();
  private cluts = new Map<string, Clut>();
  private page: { timeout: number; at: { id: number; x: number; y: number }[] } | null = null;
  private screen = { w: 720, h: 576, x: 0, y: 0 };

  /** One PES packet; null when it changes nothing on screen. */
  decode(b: Uint8Array): SubPicture | null {
    if (b[0] !== 0x20) return null;
    let changed = false;
    for (let o = 2; o + 6 <= b.length && b[o] === 0x0f; ) {
      const type = b[o + 1];
      const len = u16(b, o + 4);
      const s = b.subarray(o + 6, o + 6 + len);
      if (s.length < len) break;
      if (type === 0x10) {
        this.readPage(s);
        changed = true;
      } else if (type === 0x11) this.readRegion(s);
      else if (type === 0x12) this.readClut(s);
      else if (type === 0x13) this.readObject(s);
      else if (type === 0x14) {
        const win = s[0] & 8 && s.length >= 13;
        this.screen = { w: u16(s, 1) + 1, h: u16(s, 3) + 1, x: win ? u16(s, 5) : 0, y: win ? u16(s, 9) : 0 };
      }
      o += 6 + len;
    }
    return changed ? this.render() : null;
  }

  private readPage(s: Uint8Array) {
    if ((s[1] >> 2) & 3) {
      // Acquisition point or new page: starts from nothing.
      this.regions.clear();
      this.cluts.clear();
    }
    const at = [];
    for (let o = 2; o + 6 <= s.length; o += 6) at.push({ id: s[o], x: u16(s, o + 2), y: u16(s, o + 4) });
    this.page = { timeout: s[0] || 5, at };
  }

  private readRegion(s: Uint8Array) {
    const w = u16(s, 2);
    const h = u16(s, 4);
    const depth = 1 << ((s[6] >> 2) & 7);
    if (!w || !h || w * h > 4096 * 2304 || ![2, 4, 8].includes(depth)) return;
    let r = this.regions.get(s[0]);
    const fresh = !r || r.w !== w || r.h !== h;
    if (!r || fresh) this.regions.set(s[0], (r = { w, h, depth, clut: s[7], px: new Uint8Array(w * h), objects: [] }));
    r.depth = depth;
    r.clut = s[7];
    if (s[1] & 8 || fresh) r.px.fill(depth === 8 ? s[8] : depth === 4 ? s[9] >> 4 : (s[9] >> 2) & 3);
    r.objects = [];
    for (let o = 10; o + 6 <= s.length; ) {
      const kind = s[o + 2] >> 6;
      r.objects.push({ id: u16(s, o), x: u16(s, o + 2) & 0xfff, y: u16(s, o + 4) & 0xfff });
      o += kind === 1 || kind === 2 ? 8 : 6;
    }
  }

  private readClut(s: Uint8Array) {
    for (let o = 2; o + 4 <= s.length; ) {
      const full = s[o + 1] & 1;
      let y, cr, cb, t;
      if (full) [y, cr, cb, t] = s.subarray(o + 2, o + 6);
      else {
        y = s[o + 2] & 0xfc;
        cr = ((s[o + 2] & 3) << 6) | ((s[o + 3] & 0xc0) >> 2);
        cb = (s[o + 3] & 0x3c) << 2;
        t = (s[o + 3] & 3) << 6;
      }
      const c = 1.164 * (y - 16);
      const rgba = y ? [c + 1.596 * (cr - 128), c - 0.813 * (cr - 128) - 0.391 * (cb - 128), c + 2.018 * (cb - 128), 255 - t] : [0, 0, 0, 0];
      for (const [bit, depth] of [[0x80, 2], [0x40, 4], [0x20, 8]]) if (s[o + 1] & bit) this.clut(s[0], depth).set(rgba, s[o] * 4);
      o += full ? 6 : 4;
    }
  }

  private clut(id: number, depth: number) {
    const key = `${id}/${depth}`;
    let c = this.cluts.get(key);
    if (!c) this.cluts.set(key, (c = defaultClut(depth)));
    return c;
  }

  private readObject(s: Uint8Array) {
    if ((s[2] >> 2) & 3) return; // characters: not used by broadcasters
    const id = u16(s, 0);
    const keep = !!(s[2] & 2);
    const top = s.subarray(7, 7 + u16(s, 3));
    const low = u16(s, 5) ? s.subarray(7 + top.length, 7 + top.length + u16(s, 5)) : top;
    for (const r of this.regions.values())
      for (const at of r.objects)
        if (at.id === id) {
          drawField(top, r, at.x, at.y, keep);
          drawField(low, r, at.x, at.y + 1, keep);
        }
  }

  private render(): SubPicture {
    const { w, h, x, y } = this.screen;
    const parts: SubPicture['parts'] = [];
    for (const at of this.page!.at) {
      const r = this.regions.get(at.id);
      if (!r) continue;
      const image = new ImageData(r.w, r.h);
      const colours = new Uint32Array(this.clut(r.clut, r.depth).slice().buffer);
      const out = new Uint32Array(image.data.buffer);
      for (let i = 0; i < out.length; i++) out[i] = colours[r.px[i]];
      parts.push({ x: at.x + x, y: at.y + y, image });
    }
    return { w, h, timeout: this.page!.timeout, parts };
  }
}

/** Run-length coded lines, every other line of the picture. */
function drawField(b: Uint8Array, r: Region, x0: number, y0: number, keep: boolean) {
  let o = 0; // byte
  let bit = 0;
  let x = x0;
  let y = y0;
  let maps: Record<number, number[]> = {};
  const read = (n: number) => {
    let v = 0;
    while (n--) {
      v = (v << 1) | (((b[o] ?? 0) >> (7 - bit)) & 1);
      if (++bit === 8) {
        bit = 0;
        o++;
      }
    }
    return v;
  };
  const run = (n: number, c: number, depth: number) => {
    const colour = depth < r.depth ? (maps[depth * 10 + r.depth]?.[c] ?? widen(c, depth, r.depth)) : c;
    if (!(keep && c === 1) && y < r.h) r.px.fill(colour, y * r.w + Math.min(x, r.w), y * r.w + Math.min(x + n, r.w));
    x += n;
  };
  while (o < b.length) {
    const type = b[o++];
    bit = 0;
    if (type === 0x10) {
      while (o < b.length) {
        let c = read(2);
        if (c) run(1, c, 2);
        else if (read(1)) {
          const n = read(3) + 3;
          run(n, read(2), 2);
        } else if (read(1)) run(1, 0, 2);
        else {
          const k = read(2);
          if (k === 0) break;
          const n = k === 1 ? 2 : k === 2 ? read(4) + 12 : read(8) + 29;
          c = k === 1 ? 0 : read(2);
          run(n, c, 2);
        }
      }
    } else if (type === 0x11) {
      while (o < b.length) {
        const c = read(4);
        if (c) run(1, c, 4);
        else if (!read(1)) {
          const n = read(3);
          if (!n) break;
          run(n + 2, 0, 4);
        } else if (!read(1)) {
          const n = read(2) + 4;
          run(n, read(4), 4);
        } else {
          const k = read(2);
          const n = k < 2 ? k + 1 : k === 2 ? read(4) + 9 : read(8) + 25;
          run(n, k < 2 ? 0 : read(4), 4);
        }
      }
    } else if (type === 0x12) {
      while (o < b.length) {
        const c = read(8);
        if (c) run(1, c, 8);
        else {
          const coloured = read(1);
          const n = read(7);
          if (!coloured && !n) break;
          run(n, coloured ? read(8) : 0, 8);
        }
      }
    } else if (type === 0x20) maps[24] = [read(4), read(4), read(4), read(4)];
    else if (type === 0x21) maps[28] = Array.from({ length: 4 }, () => read(8));
    else if (type === 0x22) maps[48] = Array.from({ length: 16 }, () => read(8));
    else if (type === 0xf0) {
      x = x0;
      y += 2;
    } else return; // stuffing or damaged data
    if (bit) o++;
  }
}

/** Default tables from fewer to more colours. */
const widen = (c: number, from: number, to: number) =>
  from === 2 && to === 4 ? [0, 7, 8, 15][c] : from === 2 ? [0, 0x77, 0x88, 0xff][c] : c * 0x11;
