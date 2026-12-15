// iPhone guesses the length of a variable-bitrate MP3 from its first frames when
// the file has no Xing/VBRI header. The guess is wrong, so seeking lands in the
// wrong place and the song "ends" early. This adds a Xing header with a seek
// table (what encoders like LAME write) so iOS knows the true length.

const BITRATES = {
  1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], // MPEG1 Layer III
  2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],    // MPEG2/2.5 Layer III
};
const RATES = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

// Parse a Layer III frame header at offset i, or null.
function frameAt(b, i) {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const ver = (b[i + 1] >> 3) & 3, layer = (b[i + 1] >> 1) & 3;
  const bri = b[i + 2] >> 4, sri = (b[i + 2] >> 2) & 3, pad = (b[i + 2] >> 1) & 1;
  if (ver === 1 || layer !== 1 || bri === 0 || bri === 15 || sri === 3) return null;
  const v1 = ver === 3;
  const rate = RATES[ver][sri], kbps = BITRATES[v1 ? 1 : 2][bri];
  const len = Math.floor(((v1 ? 144 : 72) * kbps * 1000) / rate) + pad;
  const mono = (b[i + 3] >> 6) === 3;
  const side = v1 ? (mono ? 17 : 32) : (mono ? 9 : 17);
  return { len, kbps, v1, side };
}

function tagSize(b) {
  if (b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0; // "ID3"
  const size = (b[6] << 21) | (b[7] << 14) | (b[8] << 7) | b[9];
  return 10 + size + (b[5] & 0x10 ? 10 : 0);
}

const ascii = (b, i, s) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));

function firstFrame(b) {
  let i = tagSize(b);
  while (i < b.length && !(frameAt(b, i) && frameAt(b, i + frameAt(b, i).len))) i++;
  return i;
}

// The first version of this fix built the new file from blob.slice() parts. Safari
// ignores slice ranges of stored files when saving them to IndexedDB, so it saved
// [whole song][Xing frame][whole song] (seen on iOS 26; [song from first frame] in
// the last part is handled too) while reporting the intended size. Given those bytes
// and the reported size, return the original song bytes, or null.
export function undoSliceBug(b, size) {
  if (b.length <= size) return null;
  for (const n of [b.length - size, b.length - size + firstFrame(b)]) { // candidate original length
    const f = frameAt(b, n);
    if (f && ascii(b, n + 4 + f.side, 'Xing')) return b.subarray(0, n);
  }
  return null;
}

// Returns a fixed Blob, or null when the file needs no change (not MP3, CBR, or
// already has a Xing/Info/VBRI header). With copy, returns a fresh in-memory copy
// instead of null, so a song saved by the first version stops pointing at old data.
export async function fixMp3(blob, copy = false) {
  let b = new Uint8Array(await blob.arrayBuffer());
  const undone = undoSliceBug(b, blob.size);
  b = undone || b;
  const keep = () => (copy || undone ? new Blob([b], { type: blob.type || 'audio/mpeg' }) : null);
  let i = firstFrame(b);
  const first = frameAt(b, i);
  // Real MP3s start right after the ID3 tag. Bytes that only look like MP3 frames deep
  // inside another format (M4A, WAV…) must never be "fixed": that corrupts the file.
  if (!first || i - tagSize(b) > 4096) return keep();
  const x = i + 4 + first.side;
  if (ascii(b, x, 'Xing') || ascii(b, x, 'Info') || ascii(b, i + 36, 'VBRI')) return keep();

  const start = i, offsets = [];
  let vbr = false;
  while (i < b.length) {
    const f = frameAt(b, i);
    if (!f || i + f.len > b.length) {
      if (ascii(b, i, 'TAG')) break; // ID3v1 at the end
      i++; continue;                  // garbage between frames: resync
    }
    if (f.kbps !== first.kbps) vbr = true;
    offsets.push(i - start);
    i += f.len;
  }
  if (!vbr || offsets.length < 2) return keep(); // CBR: iOS's guess is already right
  const end = i;

  // Build the Xing frame from the first frame's header, picking a bitrate big enough to hold it.
  const need = 4 + first.side + 4 + 4 + 4 + 4 + 100;
  const h = b.slice(start, start + 4);
  h[1] |= 1;    // no CRC
  h[2] &= 0x0d; // clear bitrate + padding, keep sample rate + private bit
  let len = 0;
  for (let bri = 1; bri < 15 && len < need; bri++) {
    h[2] = (h[2] & 0x0f) | (bri << 4);
    len = frameAt(h, 0)?.len ?? 0;
  }
  const xing = new Uint8Array(len);
  xing.set(h, 0);
  const dv = new DataView(xing.buffer);
  const xo = 4 + first.side;
  xing.set([0x58, 0x69, 0x6e, 0x67], xo); // "Xing"
  dv.setUint32(xo + 4, 0x07);             // frames + bytes + TOC present
  dv.setUint32(xo + 8, offsets.length);
  const total = len + (end - start);
  dv.setUint32(xo + 12, total);
  for (let p = 0; p < 100; p++) {
    const at = len + offsets[Math.floor((p / 100) * offsets.length)];
    xing[xo + 16 + p] = Math.min(255, Math.floor((at / total) * 256));
  }
  // in-memory parts only: never blob.slice() a stored file (see undoSliceBug)
  return new Blob([b.subarray(0, start), xing, b.subarray(start, b.length)], { type: blob.type || 'audio/mpeg' });
}
