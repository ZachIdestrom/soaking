// Run: node weather.test.mjs
import assert from 'node:assert/strict';
import { kindOf } from './weather.js';

const expect = {
  clear: [0, 1],
  cloud: [2, 3, 45, 48],
  rain: [51, 55, 57, 61, 65, 67, 80, 82, 95, 99],
  snow: [71, 73, 75, 77, 85, 86],
};
for (const [kind, codes] of Object.entries(expect)) for (const c of codes) assert.equal(kindOf(c), kind, `code ${c}`);
console.log('ok');
