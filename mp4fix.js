// YouTube-style downloads are "fragmented" MP4 (AAC audio, often named .mp3): the
// audio sits in hundreds of small pieces, each with its own little index. iPhone plays
// that from the start, but after a seek it decides the song ends at the seek point.
// This writes one normal index (a full moov right after ftyp) for the same audio bytes.

const u32 = (b, i) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
const u64 = (b, i) => u32(b, i) * 2 ** 32 + u32(b, i + 4);

// Child boxes inside [start, end).
function boxes(b, start, end) {
  const out = [];
  for (let i = start; i + 8 <= end;) {
    let n = u32(b, i), head = 8;
    if (n === 1) { n = u64(b, i + 8); head = 16; }
    else if (n === 0) n = end - i;
    if (n < head || i + n > end) throw new Error('bad box');
    out.push({ type: String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]), start: i, end: i + n, body: i + head });
    i += n;
  }
  return out;
}

function box(type, ...parts) {
  const out = new Uint8Array(8 + parts.reduce((s, p) => s + p.length, 0));
  new DataView(out.buffer).setUint32(0, out.length);
  for (let k = 0; k < 4; k++) out[4 + k] = type.charCodeAt(k);
  let o = 8;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

const u32s = (values) => {
  const a = new Uint8Array(values.length * 4), d = new DataView(a.buffer);
  for (let k = 0; k < values.length; k++) d.setUint32(k * 4, values[k]);
  return a;
};

// Returns a normal (non-fragmented) MP4 Blob, or null when the file is not a
// single-track fragmented MP4 or has a layout this does not understand.
export async function fixMp4(blob) {
  const b = new Uint8Array(await blob.arrayBuffer());
  if (b.length > 0xf0000000 || String.fromCharCode(...b.subarray(4, 8)) !== 'ftyp') return null;
  const top = boxes(b, 0, b.length);
  const moov = top.find((x) => x.type === 'moov'), moofs = top.filter((x) => x.type === 'moof');
  if (!moov || !moofs.length) return null; // plain MP4: nothing to do
  const find = (x, t) => boxes(b, x.body, x.end).find((c) => c.type === t);
  const kids = boxes(b, moov.body, moov.end);
  const traks = kids.filter((x) => x.type === 'trak');
  const mvhd = kids.find((x) => x.type === 'mvhd'), mvex = kids.find((x) => x.type === 'mvex');
  if (traks.length !== 1 || !mvhd || !mvex) return null;
  const trex = find(mvex, 'trex');
  const trexDur = trex ? u32(b, trex.body + 12) : 0, trexSize = trex ? u32(b, trex.body + 16) : 0;

  // Walk every fragment: one chunk per run of samples.
  const sizes = [], stts = [], chunkAt = [], chunkLen = [];
  let total = 0;
  for (const moof of moofs) {
    for (const traf of boxes(b, moof.body, moof.end).filter((x) => x.type === 'traf')) {
      const tfhd = find(traf, 'tfhd');
      const f = u32(b, tfhd.body) & 0xffffff;
      let p = tfhd.body + 8, base = moof.start, defDur = trexDur, defSize = trexSize;
      if (f & 1) { base = u64(b, p); p += 8; }
      if (f & 2) p += 4;
      if (f & 8) { defDur = u32(b, p); p += 4; }
      if (f & 0x10) { defSize = u32(b, p); p += 4; }
      let at = -1;
      for (const trun of boxes(b, traf.body, traf.end).filter((x) => x.type === 'trun')) {
        const tf = u32(b, trun.body) & 0xffffff, count = u32(b, trun.body + 4);
        let q = trun.body + 8;
        if (tf & 1) { at = base + (u32(b, q) | 0); q += 4; }
        if (at < 0) return null; // no data offset given
        if (tf & 4) q += 4;
        chunkAt.push(at); chunkLen.push(count);
        for (let s = 0; s < count; s++) {
          const dur = tf & 0x100 ? u32(b, q) : defDur; if (tf & 0x100) q += 4;
          const size = tf & 0x200 ? u32(b, q) : defSize; if (tf & 0x200) q += 4;
          if (tf & 0x400) q += 4;
          if (tf & 0x800) q += 4;
          sizes.push(size); at += size; total += dur;
          if (stts.length && stts[stts.length - 1] === dur) stts[stts.length - 2]++; else stts.push(1, dur);
        }
        if (at > b.length) return null;
      }
    }
  }
  if (!sizes.length) return null;

  // Copy of a header box with its duration set (version 1 boxes use 64-bit fields).
  const withDur = (x, at, dur) => {
    const c = b.slice(x.start, x.end), d = new DataView(c.buffer), o = x.body - x.start;
    if (c[o] === 1) { d.setUint32(o + at + 8, Math.floor(dur / 2 ** 32)); d.setUint32(o + at + 12, dur % 2 ** 32); }
    else d.setUint32(o + at, dur);
    return c;
  };
  const scale = (x) => u32(b, x.body + (b[x.body] === 1 ? 20 : 12));
  const raw = (x) => b.subarray(x.start, x.end);
  const trak = traks[0], mdia = find(trak, 'mdia'), mdhd = find(mdia, 'mdhd');
  const minf = find(mdia, 'minf'), stsd = find(find(minf, 'stbl'), 'stsd');
  const movieDur = Math.round((total * scale(mvhd)) / scale(mdhd));
  const stsc = [];
  chunkLen.forEach((n, k) => { if (n !== chunkLen[k - 1]) stsc.push(k + 1, n, 1); });
  const rebuild = (x, change) => boxes(b, x.body, x.end).map((c) => (c.type in change ? change[c.type](c) : raw(c)));
  const none = new Uint8Array(0);
  const build = (shift) => box('moov', ...rebuild(moov, {
    mvhd: (c) => withDur(c, 16, movieDur),
    mvex: () => none,
    trak: (t) => box('trak', ...rebuild(t, {
      tkhd: (c) => withDur(c, 20, movieDur),
      edts: () => none, // edit lists in fragmented files have no usable length
      mdia: (m) => box('mdia', ...rebuild(m, {
        mdhd: (c) => withDur(c, 16, total),
        minf: (i) => box('minf', ...rebuild(i, {
          stbl: () => box('stbl', raw(stsd),
            box('stts', u32s([0, stts.length / 2, ...stts])),
            box('stsc', u32s([0, stsc.length / 3, ...stsc])),
            box('stsz', u32s([0, 0, sizes.length]), u32s(sizes)),
            box('stco', u32s([0, chunkAt.length]), u32s(chunkAt.map((o) => o + shift)))),
        })),
      })),
    })),
  }));
  const newMoov = build(build(0).length); // the audio moves down by the size of the new moov

  // Old indexes become padding; a "dash" brand would make players expect fragments.
  for (const x of top) if (['moov', 'moof', 'sidx', 'mfra'].includes(x.type)) b.set([0x66, 0x72, 0x65, 0x65], x.start + 4); // "free"
  if (String.fromCharCode(...b.subarray(8, 12)) === 'dash') b.set([0x4d, 0x34, 0x41, 0x20], 8); // "M4A "
  const ftypEnd = top[0].end;
  return new Blob([b.subarray(0, ftypEnd), newMoov, b.subarray(ftypEnd)], { type: 'audio/mp4' });
}
