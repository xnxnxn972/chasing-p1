/**
 * Fragmented MP4 -> standard ("progressive") MP4, in the browser, no copying
 * of media data beyond one pass.
 *
 * WHY: Chrome's MediaRecorder writes MP4 as a stream: an empty index (moov
 * with mvex) followed by moof/mdat fragments, with no total duration anywhere
 * up front. Chrome plays that fine, but WhatsApp, Android galleries and many
 * upload pipelines read only the start and show a ~3 second clip. Rewriting
 * it as ftyp + moov (full sample tables, real durations) + one mdat is what
 * every player expects. Encoded data is untouched, so there is no quality loss.
 *
 * Returns null when the input is not fragmented (Safari already writes a
 * standard file) or cannot be parsed; the caller then keeps the original.
 */

type Box = { type: string; start: number; size: number; hdr: number };

const td = new TextDecoder('latin1');

function readBoxes(v: DataView, start: number, end: number): Box[] {
  const out: Box[] = [];
  let p = start;
  while (p + 8 <= end) {
    let size = v.getUint32(p);
    const type = td.decode(new Uint8Array(v.buffer, v.byteOffset + p + 4, 4));
    let hdr = 8;
    if (size === 1) {
      size = Number(v.getBigUint64(p + 8));
      hdr = 16;
    } else if (size === 0) size = end - p;
    if (size < hdr || p + size > end) break;
    out.push({ type, start: p, size, hdr });
    p += size;
  }
  return out;
}

const kids = (v: DataView, b: Box, skip = 0) => readBoxes(v, b.start + b.hdr + skip, b.start + b.size);
const find = (bs: Box[], t: string) => bs.find((b) => b.type === t);

interface Sample { offset: number; size: number; duration: number; flags: number; cts: number }
interface Track {
  id: number;
  timescale: number;
  handler: string;
  stsd: Uint8Array;
  hdlr: Uint8Array;
  mediaHeader: Uint8Array; // vmhd or smhd
  dinf: Uint8Array;
  tkhdTail: Uint8Array; // the last 8 bytes of tkhd: width, height
  language: number;
  def: { duration: number; size: number; flags: number };
  samples: Sample[];
  /** Decode time reached so far, in the track's timescale. */
  dts: number;
}

const bytes = (v: DataView, b: Box) => new Uint8Array(v.buffer, v.byteOffset + b.start, b.size);

export function remuxFragmentedMp4(buf: ArrayBuffer): Uint8Array<ArrayBuffer> | null {
  const v = new DataView(buf);
  const top = readBoxes(v, 0, buf.byteLength);
  const moov = find(top, 'moov');
  if (!moov || !top.some((b) => b.type === 'moof')) return null;

  const mv = kids(v, moov);
  const mvhd = find(mv, 'mvhd');
  if (!mvhd) return null;
  const mvhdVer = v.getUint8(mvhd.start + mvhd.hdr);
  const movieScale = v.getUint32(mvhd.start + mvhd.hdr + (mvhdVer === 1 ? 20 : 12));

  const tracks = new Map<number, Track>();
  for (const trak of mv.filter((b) => b.type === 'trak')) {
    const tk = kids(v, trak);
    const tkhd = find(tk, 'tkhd'), mdia = find(tk, 'mdia');
    if (!tkhd || !mdia) return null;
    const tkVer = v.getUint8(tkhd.start + tkhd.hdr);
    const id = v.getUint32(tkhd.start + tkhd.hdr + (tkVer === 1 ? 20 : 12));
    const md = kids(v, mdia);
    const mdhd = find(md, 'mdhd'), hdlr = find(md, 'hdlr'), minf = find(md, 'minf');
    if (!mdhd || !hdlr || !minf) return null;
    const mdVer = v.getUint8(mdhd.start + mdhd.hdr);
    const timescale = v.getUint32(mdhd.start + mdhd.hdr + (mdVer === 1 ? 20 : 12));
    const language = v.getUint16(mdhd.start + mdhd.hdr + (mdVer === 1 ? 32 : 20));
    const handler = td.decode(new Uint8Array(buf, hdlr.start + hdlr.hdr + 8, 4));
    const mi = kids(v, minf);
    const mh = find(mi, 'vmhd') ?? find(mi, 'smhd'), dinf = find(mi, 'dinf'), stbl = find(mi, 'stbl');
    const stsd = stbl ? find(kids(v, stbl), 'stsd') : undefined;
    if (!mh || !dinf || !stsd) return null;
    tracks.set(id, {
      id, timescale, handler, language,
      stsd: bytes(v, stsd), hdlr: bytes(v, hdlr), mediaHeader: bytes(v, mh), dinf: bytes(v, dinf),
      tkhdTail: new Uint8Array(buf, tkhd.start + tkhd.size - 8, 8),
      def: { duration: 0, size: 0, flags: 0 },
      samples: [],
      dts: 0
    });
  }
  const mvex = find(mv, 'mvex');
  if (mvex) {
    for (const trex of kids(v, mvex).filter((b) => b.type === 'trex')) {
      const o = trex.start + trex.hdr;
      const t = tracks.get(v.getUint32(o + 4));
      if (t) t.def = { duration: v.getUint32(o + 12), size: v.getUint32(o + 16), flags: v.getUint32(o + 20) };
    }
  }

  // Walk the fragments, collecting every sample's position, size and timing.
  for (const moof of top.filter((b) => b.type === 'moof')) {
    for (const traf of kids(v, moof).filter((b) => b.type === 'traf')) {
      const tf = kids(v, traf);
      const tfhd = find(tf, 'tfhd');
      if (!tfhd) return null;
      let o = tfhd.start + tfhd.hdr;
      const tfFlags = v.getUint32(o) & 0xffffff;
      const t = tracks.get(v.getUint32(o + 4));
      if (!t) continue;
      o += 8;
      let base = moof.start;
      if (tfFlags & 0x01) { base = Number(v.getBigUint64(o)); o += 8; }
      if (tfFlags & 0x02) o += 4;
      let dDur = t.def.duration, dSize = t.def.size, dFlags = t.def.flags;
      if (tfFlags & 0x08) { dDur = v.getUint32(o); o += 4; }
      if (tfFlags & 0x10) { dSize = v.getUint32(o); o += 4; }
      if (tfFlags & 0x20) { dFlags = v.getUint32(o); o += 4; }
      // Each fragment says when it starts. If frames were dropped (a slow
      // phone, a throttled tab) that start is later than the durations so far
      // add up to: stretch the previous frame over the gap, or the picture
      // would drift ahead of the sound.
      const tfdt = find(tf, 'tfdt');
      if (tfdt) {
        const at = v.getUint8(tfdt.start + tfdt.hdr) === 1 ? Number(v.getBigUint64(tfdt.start + tfdt.hdr + 4)) : v.getUint32(tfdt.start + tfdt.hdr + 4);
        const last = t.samples[t.samples.length - 1];
        if (last && at > t.dts) last.duration += at - t.dts;
        if (at > t.dts) t.dts = at;
      }
      for (const trun of tf.filter((b) => b.type === 'trun')) {
        let p = trun.start + trun.hdr;
        const ver = v.getUint8(p);
        const fl = v.getUint32(p) & 0xffffff;
        const n = v.getUint32(p + 4);
        p += 8;
        let dataOff = base;
        if (fl & 0x01) { dataOff = base + v.getInt32(p); p += 4; }
        let firstFlags: number | null = null;
        if (fl & 0x04) { firstFlags = v.getUint32(p); p += 4; }
        let pos = dataOff;
        for (let i = 0; i < n; i++) {
          const duration = fl & 0x100 ? v.getUint32((p += 4) - 4) : dDur;
          const size = fl & 0x200 ? v.getUint32((p += 4) - 4) : dSize;
          let flags = fl & 0x400 ? v.getUint32((p += 4) - 4) : dFlags;
          if (i === 0 && firstFlags !== null) flags = firstFlags;
          const cts = fl & 0x800 ? (ver === 0 ? v.getUint32((p += 4) - 4) : v.getInt32((p += 4) - 4)) : 0;
          if (pos + size > buf.byteLength) return null;
          t.samples.push({ offset: pos, size, duration, flags, cts });
          t.dts += duration;
          pos += size;
        }
      }
    }
  }
  const list = [...tracks.values()].filter((t) => t.samples.length);
  if (!list.length) return null;
  // Hold the last video frame until the sound ends, as a player would.
  const endSec = Math.max(...list.map((t) => t.samples.reduce((a, x) => a + x.duration, 0) / t.timescale));
  for (const t of list) {
    if (t.handler !== 'vide') continue;
    const have = t.samples.reduce((a, x) => a + x.duration, 0);
    const want = Math.round(endSec * t.timescale);
    if (want > have) t.samples[t.samples.length - 1].duration += want - have;
  }

  // ---- write the standard file ----
  const enc = new TextEncoder();
  const cat = (parts: Uint8Array[]) => {
    const n = parts.reduce((s, x) => s + x.length, 0), out = new Uint8Array(n);
    let k = 0;
    for (const x of parts) { out.set(x, k); k += x.length; }
    return out;
  };
  const u32 = (...xs: number[]) => { const b = new Uint8Array(4 * xs.length), d = new DataView(b.buffer); xs.forEach((x, i) => d.setUint32(4 * i, x >>> 0)); return b; };
  const u16 = (...xs: number[]) => { const b = new Uint8Array(2 * xs.length), d = new DataView(b.buffer); xs.forEach((x, i) => d.setUint16(2 * i, x & 0xffff)); return b; };
  const box = (type: string, ...parts: Uint8Array[]) => { const body = cat(parts); return cat([u32(8 + body.length), enc.encode(type), body]); };
  const full = (type: string, ver: number, flags: number, ...parts: Uint8Array[]) => box(type, u32((ver << 24) | flags), ...parts);
  const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

  const durOf = (t: Track) => t.samples.reduce((s, x) => s + x.duration, 0);
  const movieDur = Math.max(...list.map((t) => Math.round((durOf(t) * movieScale) / t.timescale)));

  const stbl = (t: Track, chunkOffset: number) => {
    const s = t.samples;
    // stts: run-length durations
    const stts: number[] = [];
    for (const x of s) {
      if (stts.length && stts[stts.length - 1] === x.duration) stts[stts.length - 2]++;
      else stts.push(1, x.duration);
    }
    const parts = [t.stsd, full('stts', 0, 0, u32(stts.length / 2, ...stts))];
    if (s.some((x) => x.cts !== 0)) {
      const ctts: number[] = [];
      for (const x of s) {
        if (ctts.length && ctts[ctts.length - 1] === x.cts) ctts[ctts.length - 2]++;
        else ctts.push(1, x.cts);
      }
      parts.push(full('ctts', 1, 0, u32(ctts.length / 2, ...ctts)));
    }
    if (t.handler === 'vide') {
      const sync = s.map((x, i) => (x.flags & 0x10000 ? 0 : i + 1)).filter(Boolean);
      if (sync.length && sync.length < s.length) parts.push(full('stss', 0, 0, u32(sync.length, ...sync)));
    }
    parts.push(full('stsc', 0, 0, u32(1, 1, s.length, 1)));
    parts.push(full('stsz', 0, 0, u32(0, s.length, ...s.map((x) => x.size))));
    parts.push(full('stco', 0, 0, u32(1, chunkOffset)));
    return box('stbl', ...parts);
  };

  const build = (offsets: number[]) =>
    box(
      'moov',
      full('mvhd', 0, 0, u32(0, 0, movieScale, movieDur, 0x10000), u16(0x100), new Uint8Array(10), MATRIX, new Uint8Array(24), u32(Math.max(...list.map((t) => t.id)) + 1)),
      ...list.map((t, i) =>
        box(
          'trak',
          full('tkhd', 0, 3, u32(0, 0, t.id, 0, Math.round((durOf(t) * movieScale) / t.timescale)), new Uint8Array(8), u16(0, 0, t.handler === 'soun' ? 0x100 : 0, 0), MATRIX, t.tkhdTail),
          box(
            'mdia',
            full('mdhd', 0, 0, u32(0, 0, t.timescale, durOf(t)), u16(t.language, 0)),
            t.hdlr,
            box('minf', t.mediaHeader, t.dinf, stbl(t, offsets[i]))
          )
        )
      )
    );

  const ftyp = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isom'), enc.encode('iso2'), enc.encode('avc1'), enc.encode('mp41'));
  const moovSize = build(list.map(() => 0)).length;
  const sizes = list.map((t) => t.samples.reduce((s, x) => s + x.size, 0));
  const mdatStart = ftyp.length + moovSize;
  const offsets: number[] = [];
  let at = mdatStart + 8;
  for (const n of sizes) { offsets.push(at); at += n; }
  const total = at - mdatStart;
  if (at > 0xffffffff) return null;

  const out = new Uint8Array(at);
  out.set(ftyp, 0);
  out.set(build(offsets), ftyp.length);
  new DataView(out.buffer).setUint32(mdatStart, total);
  out.set(enc.encode('mdat'), mdatStart + 4);
  const src = new Uint8Array(buf);
  let w = mdatStart + 8;
  for (const t of list) for (const x of t.samples) { out.set(src.subarray(x.offset, x.offset + x.size), w); w += x.size; }
  return out;
}
