import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { toneOf } from '../src/tone.ts';

const kit = createRequire(import.meta.url)('../docs/dashboard-standard/ga-dash.js');

test('the shared dashboard file uses the same colour scale as Campaign', () => {
  for (let p = 0; p <= 100; p += 2.5)
    for (const target of [10, 30, 80]) assert.equal(kit.tone(p, target), toneOf(p, target));
  assert.equal(kit.tone(50, 0), 'none');
});
test('a number always ends on the text the page wrote', () => {
  for (const s of ['1,204', '$12,345.60', '4.2%', '+12%', '-3', '1204', ' 7 ', '35.0', '1.1k'])
    assert.equal(kit.format(kit.parse(s), kit.parse(s).n), s);
  for (const s of ['Dec 31', '12/31', '3 days ago', '1.2.3', '—', '', '2026-12-31', '10:30'])
    assert.equal(kit.parse(s), null, s);
});
test('only a level from 0 to 100 gets a dial', () => {
  assert.equal(kit.percentOf('32%'), 32);
  for (const s of ['+12%', '140%', '32', '3/5']) assert.equal(kit.percentOf(s), null, s);
});
