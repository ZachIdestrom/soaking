// Run: node mp4fix.test.mjs   (needs ffmpeg + ffprobe)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixMp4 } from './mp4fix.js';

const dir = mkdtempSync(join(tmpdir(), 'mp4fix-'));
const run = (cmd, args) => execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const make = (name, flags) => {
  const out = join(dir, name);
  run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=f=220:d=60', '-c:a', 'aac', '-b:a', '96k', ...flags, out]);
  return out;
};
const duration = (f) => +run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]);
const packets = (f) => run('ffmpeg', ['-v', 'error', '-i', f, '-map', '0:a', '-c', 'copy', '-f', 'md5', '-']); // hash of the raw audio
const blobOf = (f) => new Blob([readFileSync(f)]);

// leaves normal files alone
assert.equal(await fixMp4(blobOf(make('plain.m4a', []))), null, 'plain MP4 untouched');
assert.equal(await fixMp4(blobOf(make('song.mp3', ['-c:a', 'libmp3lame']))), null, 'MP3 untouched');
assert.equal(await fixMp4(new Blob([new Uint8Array(100)])), null, 'junk untouched');

// fragmented layouts: YouTube-style dash, and the older absolute-offset kind
const layouts = {
  dash: ['-f', 'mp4', '-movflags', 'dash+frag_keyframe+empty_moov+default_base_moof', '-frag_duration', '5000000'],
  legacy: ['-f', 'mp4', '-movflags', 'frag_keyframe+empty_moov', '-frag_duration', '5000000'],
};
for (const [name, flags] of Object.entries(layouts)) {
  const frag = make(`${name}.mp4`, flags);
  const fixed = await fixMp4(blobOf(frag));
  assert.ok(fixed, `${name}: fragmented file gets fixed`);
  const out = join(dir, `${name}-fixed.m4a`);
  writeFileSync(out, Buffer.from(await fixed.arrayBuffer()));
  assert.equal(packets(out), packets(frag), `${name}: same audio, byte for byte`);
  assert.ok(Math.abs(duration(out) - 60) < 0.1, `${name}: duration ${duration(out)}`);
  assert.equal(run('ffprobe', ['-v', 'error', '-show_entries', 'format=format_name', '-of', 'csv=p=0', out]).includes('mp4'), true);
  assert.equal(spawnSync('ffmpeg', ['-v', 'warning', '-i', out, '-f', 'null', '-']).stderr.toString(), '', `${name}: decodes cleanly`);
  assert.equal(await fixMp4(fixed), null, `${name}: fixing twice does nothing`);
}
console.log('ok');
