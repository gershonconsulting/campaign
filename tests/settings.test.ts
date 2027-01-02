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

test('Settings shows LinkedIn account first, then General, Team and Reports only, and names no internal provider', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  const view = app.slice(app.indexOf('function SettingsView('), app.indexOf('function Guest()'));
  assert.deepEqual(
    [...view.matchAll(/\['([a-z]+)', '[^']+'\]/g)].map((m) => m[1]),
    ['linkedin', 'general', 'team', 'reports'],
  );
  assert.doesNotMatch(view, /Supabase|Unipile|Snippet|Blacklist|Integrations|Clients/i);
});

test('the scheduled report obeys Settings before it reads or sends anything', async () => {
  const fn = await readFile('supabase/functions/campaign-daily-report/index.ts', 'utf8');
  // campaign_report_targets() reads the Yes/No of each account (tests/onboarding.test.ts).
  assert.ok(fn.indexOf("rpc('campaign_report_targets'") > 0);
  assert.ok(
    fn.indexOf("rpc('campaign_report_targets'") < fn.indexOf("rpc('campaign_engine_report'"),
  );
});

test('the former LinkedIn accounts address still opens, inside Settings', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  const connect = await readFile('supabase/functions/linkedin-connect/index.ts', 'utf8');
  assert.match(connect, /#senders`/); // where LinkedIn's sign-in returns
  assert.match(app, /page === 'senders'\s*\? 'linkedin'/);
  assert.doesNotMatch(app, /\['senders', /); // not in the menu
});

test('there is no Contacts page; prospects stay inside their campaign', async () => {
  const app = await readFile('src/App.tsx', 'utf8');
  assert.doesNotMatch(app, /\['contacts', 'Contacts'/);
  assert.match(app, /\['campaigns', 'contacts'\]\.includes\(page\)/); // old address opens Campaigns
  assert.match(app, /<Contacts[^>]*campaignId=/);
});

test('onboarding follows the order Olivier set, and Radar never blocks the end', async () => {
  const src = await readFile('src/Onboarding.tsx', 'utf8');
  assert.deepEqual(
    [...src.matchAll(/short: '([^']+)'/g)].map((m) => m[1]),
    ['You', 'Customers', 'Knowledge', 'Signals', 'Reports and people'],
  );
  assert.ok(src.indexOf('<LinkedInStep') < src.indexOf('<RadarConnection'));
  assert.match(src, /usesRadar\(data\) && <RadarConnection/); // No in Settings removes it
  assert.doesNotMatch(
    src.slice(src.indexOf('const missing'), src.indexOf('return (', src.indexOf('const missing'))),
    /radar/i,
  );
});
