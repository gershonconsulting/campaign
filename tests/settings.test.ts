import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { emptyWorkspace } from '../src/workspace.ts';
import { usesRadar } from '../src/model.ts';

test('Radar is on until someone answers No', () => {
  const d = emptyWorkspace();
  assert.equal(usesRadar(d), true);
  d.settings.radar = false;
  assert.equal(usesRadar(d), false);
  d.settings.radar = true;
  assert.equal(usesRadar(d), true);
});

test('Settings shows General, LinkedIn account, Team and Reports only, and names no internal provider', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  const view = app.slice(app.indexOf('function SettingsView('), app.indexOf('function Guest()'));
  assert.deepEqual(
    [...view.matchAll(/\['([a-z]+)', '[^']+'\]/g)].map((m) => m[1]),
    ['general', 'linkedin', 'team', 'reports'],
  );
  assert.doesNotMatch(view, /Supabase|Unipile|Snippet|Blacklist|Integrations|Clients/i);
});

test('the scheduled report obeys Settings before it reads or sends anything', async () => {
  const fn = await readFile('supabase/functions/campaign-daily-report/index.ts', 'utf8');
  assert.ok(fn.indexOf('settings->>digest') > 0);
  assert.ok(fn.indexOf('settings->>digest') < fn.indexOf("rpc('campaign_engine_report'"));
});

test('the former LinkedIn accounts address still opens, inside Settings', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  const connect = await readFile('supabase/functions/linkedin-connect/index.ts', 'utf8');
  assert.match(connect, /#senders`/); // where LinkedIn's sign-in returns
  assert.match(app, /page === 'senders'\s*\? 'linkedin'/);
  assert.doesNotMatch(app, /\['senders', /); // not in the menu
});
