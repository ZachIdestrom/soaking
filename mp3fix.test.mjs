// Run: node mp3fix.test.mjs  (needs ffmpeg/ffprobe)
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixMp3 } from './mp3fix.js';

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
// decodes cleanly end to end
execSync(`ffmpeg -v error -xerror -i "${join(dir, 'out.mp3')}" -f null -`);
console.log('ok, fixed duration', d);
