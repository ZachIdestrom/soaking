// Run: node mp3fix.test.mjs  (needs ffmpeg/ffprobe)
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixMp3, undoSliceBug } from './mp3fix.js';

const dir = mkdtempSync(join(tmpdir(), 'mp3fix-'));
const src = `aevalsrc='if(lt(mod(t\\,10)\\,5)\\,0.3*sin(2*PI*220*t)\\,0.3*(random(0)*2-1))':d=60:s=44100`;
const make = (name, args) => {
  const p = join(dir, name);
  execSync(`ffmpeg -loglevel error -y -f lavfi -i "${src}" -ac 2 -c:a libmp3lame ${args} "${p}"`);
  return new Blob([readFileSync(p)], { type: 'audio/mpeg' });
};
const dur = async (blob) => {
  const p = join(dir, 'out.mp3');
  writeFileSync(p, Buffer.from(await blob.arrayBuffer()));
  // -v error + estimate-from-header only: ffprobe trusts Xing like iOS does
  return +execSync(`ffprobe -v error -show_entries format=duration -of csv=p=0 "${p}"`).toString();
};

assert.equal(await fixMp3(make('xing.mp3', '-q:a 4')), null, 'already has Xing header');
assert.equal(await fixMp3(make('cbr.mp3', '-b:a 128k')), null, 'CBR needs no fix');
assert.equal(await fixMp3(new Blob([new Uint8Array(1000)])), null, 'not an mp3');

const fixed = await fixMp3(make('noxing.mp3', '-q:a 4 -write_xing 0'));
assert.ok(fixed, 'VBR without header gets fixed');
const d = await dur(fixed);
assert.ok(Math.abs(d - 60) < 0.2, `fixed duration ${d} should be ~60s`);
assert.equal(await fixMp3(fixed), null, 'fixing twice is a no-op');
// recover a song saved by Safari's slice bug: [orig][xing][orig from first frame]
const same = (x, y) => Buffer.compare(Buffer.from(x), Buffer.from(y)) === 0; // no giant diffs
const orig = new Uint8Array(readFileSync(join(dir, 'noxing.mp3')));
const good = new Uint8Array(await fixed.arrayBuffer());
const start = Buffer.from(good).indexOf('Xing') - 36; // MPEG1 stereo: header + 32 bytes side info
const xingLen = good.length - orig.length;
const xingFrame = good.subarray(start, start + xingLen);
const bad = Buffer.concat([orig, xingFrame, orig]); // layout seen on iOS: both slice ranges ignored
assert.ok(same(undoSliceBug(new Uint8Array(bad), good.length), orig), 'recovers the original bytes');
const bad2 = Buffer.concat([orig, xingFrame, orig.subarray(start)]); // only the first range ignored
assert.ok(same(undoSliceBug(new Uint8Array(bad2), good.length), orig), 'recovers the other layout too');
assert.equal(undoSliceBug(orig, orig.length), null, 'healthy file untouched');
const refixed = await fixMp3({ size: good.length, type: 'audio/mpeg', arrayBuffer: async () => new Uint8Array(bad).buffer });
assert.ok(same(new Uint8Array(await refixed.arrayBuffer()), good), 'doubled song repairs to a clean fix');
assert.ok(same(new Uint8Array(await (await fixMp3(fixed, true)).arrayBuffer()), good), 'copy mode returns the same bytes');
const cbr = make('cbr2.mp3', '-b:a 128k');
assert.equal((await fixMp3(cbr, true)).size, cbr.size, 'copy mode copies files that need no fix');
// MP3-looking bytes deep inside another format (an M4A, say) are left alone
assert.equal(await fixMp3(new Blob([new Uint8Array(8192), orig])), null, 'never "fixes" a non-MP3 file');
// decodes cleanly end to end
execSync(`ffmpeg -v error -xerror -i "${join(dir, 'out.mp3')}" -f null -`);
console.log('ok, fixed duration', d);
