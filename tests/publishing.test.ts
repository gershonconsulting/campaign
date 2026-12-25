import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

// A catch-all rule answers a missing script with the home page. That answer is cached
// for hours and leaves the app blank, so a missing file must be a real 404.
test('a missing file is answered with a 404, never with the home page', () => {
  assert.equal(existsSync(new URL('../public/_redirects', import.meta.url)), false);
  assert.equal(existsSync(new URL('../public/404.html', import.meta.url)), true);
});
