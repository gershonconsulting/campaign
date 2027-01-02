import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';

test('every icon the page and manifest point to exists', async () => {
  const html = await readFile('index.html', 'utf8');
  const manifest = JSON.parse(await readFile('public/site.webmanifest', 'utf8'));
  const links = [...html.matchAll(/<link rel="[^"]*" href="(\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(links.includes('/favicon.ico'));
  assert.ok(links.includes('/apple-touch-icon.png'));
  for (const path of [...links, ...manifest.icons.map((i: { src: string }) => i.src)])
    await access(`public${path}`);
});
