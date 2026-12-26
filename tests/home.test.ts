import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

// The public home page presents Campaign as its own product.
test('home page and page description never mention Radar', async () => {
  for (const file of ['src/Home.tsx', 'index.html']) {
    const text = await readFile(file, 'utf8');
    assert.equal(/radar/i.test(text), false, `${file} mentions Radar`);
  }
});

test('home page offers sign-in and shows no email addresses or customer names', async () => {
  const text = await readFile('src/Home.tsx', 'utf8');
  assert.ok(text.includes('onSignIn'));
  assert.equal(/[\w.]+@[\w.]+\.\w+/.test(text), false);
  assert.equal(/agentdisco|pilot 01/i.test(text), false);
});

test('visitors who are not signed in get the home page first', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  assert.ok(app.includes('if (!session) return <Guest />;'));
  assert.ok(app.includes("location.hash === '#signin'"));
});
