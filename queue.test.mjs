// Run: node queue.test.mjs
import assert from 'node:assert/strict';
import { buildOrder, nextPos } from './queue.js';

assert.deepEqual(buildOrder(3, false), [0, 1, 2]);
for (let i = 0; i < 50; i++) {
  const o = buildOrder(5, true, 3);
  assert.equal(o[0], 3, 'tapped song plays first');
  assert.deepEqual([...o].sort(), [0, 1, 2, 3, 4], 'every song once');
}
assert.equal(nextPos(0, 3, false), 1);
assert.equal(nextPos(2, 3, false), -1, 'stop at end by default');
assert.equal(nextPos(2, 3, true), 0, 'loop wraps');
assert.equal(nextPos(0, 1, true), 0, 'single song loops');
assert.equal(nextPos(0, 0, true), -1, 'empty list stops');
console.log('ok');
