import assert from 'node:assert/strict';
import test from 'node:test';
import { eased } from '../src/motion.ts';

test('a moving number starts at the old value and ends exactly on the new one', () => {
  assert.equal(eased(0, 132, 0), 0);
  assert.equal(eased(0, 132, -0.1), 0);
  assert.equal(eased(0, 132, 1), 132);
  assert.equal(eased(20, 5, 1.4), 5);
  let before = 0;
  for (let t = 0; t <= 1; t += 0.1) {
    const now = eased(0, 132, t);
    assert.ok(now >= before && now <= 132);
    before = now;
  }
});
