import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addReportEmail, profileName, readProfile, readWebsite } from '../src/onboarding.ts';
import { suggestPersonas } from '../src/personas.ts';
import {
  askPersonas,
  askSignals,
  leadGroups,
  readPersonas,
  readSignals,
} from '../supabase/functions/_shared/writer.ts';
import { leadOf, readLeads, readOwnProfile } from '../supabase/functions/_shared/onboarding.ts';
import {
  decodePage,
  linksToRead,
  pageText,
  privateAddress,
  readSite,
} from '../supabase/functions/_shared/website.ts';
import { html, subject } from '../supabase/functions/_shared/daily-report.ts';
import { demoData } from './fixtures/workspace.ts';
import { writtenKnowledge } from './fixtures/knowledge.ts';

test('the two first answers are read the way people paste them', () => {
  assert.equal(
    readProfile(' linkedin.com/in/Jane-Doe/?x=1 '),
    'https://www.linkedin.com/in/Jane-Doe',
  );
  for (const bad of ['', 'jane', 'https://www.linkedin.com/company/acme', 'https://x.com/in/jane'])
    assert.equal(readProfile(bad), '', bad);
  assert.equal(profileName('https://fr.linkedin.com/in/Andr%C3%A9'), 'andré');
  assert.equal(readWebsite('Acme.com'), 'https://acme.com/');
  assert.equal(readWebsite('http://www.acme.co.uk/fr#x'), 'http://www.acme.co.uk/fr');
  for (const bad of [
    'acme',
    'http://127.0.0.1/',
    'http://2130706433/',
    'http://[::1]/',
    'http://localhost/',
    'http://db.internal/',
    'https://acme.com:8443/',
    'https://u:p@acme.com/',
    'ftp://acme.com/',
    'linkedin.com/in/jane',
  ])
    assert.equal(readWebsite(bad), '', bad);
});

test('report addresses are checked, unique and at most five', () => {
  const ok = addReportEmail([], ' One@Acme.com ');
  assert.deepEqual(ok, { list: ['one@acme.com'] });
  assert.ok('error' in addReportEmail(['one@acme.com'], 'ONE@acme.com'));
  for (const bad of ['a', 'a@b', 'a@b.com,c@d.com', 'a b@c.com'])
    assert.ok('error' in addReportEmail([], bad), bad);
  assert.ok('error' in addReportEmail(['a', 'b', 'c', 'd', 'e'], 'f@acme.com'));
});

const page = (body: string, title = 'Acme') =>
  `<html><head><title>${title}</title><meta name="description" content="We&#39;re makers"></head><body><nav><a href="/about">About us</a></nav>${body}</body></html>`;

test('a website becomes text: no scripts, each menu line once, most telling pages', async () => {
  const t = pageText(page('<script>var a=1</script><h1>Caf&eacute; &amp; <b>Co</b></h1><p>Hi</p>'));
  assert.equal(t.title, 'Acme');
  assert.deepEqual(t.text.split('\n'), ["We're makers", 'About us', 'Café & Co', 'Hi']);
  assert.deepEqual(
    linksToRead(
      `<a href="/blog/x">b</a><a href="/services/a/b">s</a><a href="/produits?u=1">p</a><a href="https://www.acme.com/about#t">a</a>
       <a href="https://other.com/about">o</a><a href="/about.pdf">d</a><a href="mailto:a@acme.com">m</a><a href="/privacy-about">l</a>`,
      'https://acme.com/',
    ),
    ['https://www.acme.com/about', 'https://acme.com/produits', 'https://acme.com/services/a/b'],
  );
  const opened: string[] = [];
  const site = await readSite('acme.com', async (url) => {
    opened.push(url);
    if (url.endsWith('/broken')) throw new Error('x');
    return { url, html: page(`<p>${url} ${'sells fine things '.repeat(20)}</p>`) };
  });
  assert.deepEqual(opened, ['https://acme.com/', 'https://acme.com/about']);
  assert.equal(site.site, 'acme.com');
  assert.equal(site.body.match(/About us/g)?.length, 1);
  await assert.rejects(
    readSite('acme.com', async (url) => ({ url, html: '<div id="root"></div>' })),
    /almost no text/,
  );
  await assert.rejects(
    readSite('acme.com', async () => Promise.reject(new TypeError('dns'))),
    /could not be read/,
  );
  await assert.rejects(readSite('http://10.0.0.1/'), /company\.com/);
  const latin = new Uint8Array([0x43, 0x61, 0x66, 0xe9]);
  assert.equal(decodePage(latin, 'text/html; charset=ISO-8859-1'), 'Café');
});

test('addresses inside a private network are never opened', () => {
  for (const ip of [
    '10.1.1.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.20.0.1',
    '192.168.1.1',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:10.0.0.1',
  ])
    assert.equal(privateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '2606:4700::1111'])
    assert.equal(privateAddress(ip), false, ip);
});

const row = (i: number) => ({
  id: `ACwAA${i}`,
  display_name: 'Secret Name',
  profile_url: 'https://www.linkedin.com/in/secret',
  location: 'Paris, France',
  work_experience: [
    { job_title: 'Old job', ended_on: '2020-01', company: { name: 'Old Co' } },
    {
      job_title: 'CEO',
      company: { name: 'Secret Co', industries: ['Retail'], headcount_range: { from: 11, to: 50 } },
    },
  ],
});
test('leads keep what describes a customer and nothing about who they are', async () => {
  assert.deepEqual(leadOf(row(1)), {
    title: 'CEO',
    industry: 'Retail',
    size: '11',
    geo: 'Paris, France',
  });
  assert.deepEqual(leadOf({}), { title: '', industry: '', size: '', geo: '' });
  const calls: { path: string; body: unknown }[] = [];
  const call = (rows: number, total?: number) =>
    (async (_a: string, path: string, init?: RequestInit) => {
      calls.push({ path, body: JSON.parse(String(init?.body)) });
      return { data: Array.from({ length: rows }, (_, i) => row(i)), total_count: total };
    }) as never;
  const many = await readLeads(call(100, 950), 'acc_1', {});
  assert.equal(many.leads.length, 200, 'two pages at most');
  assert.equal(many.total, 950);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], {
    path: 'linkedin/sales-navigator/search/people?offset=0&limit=100',
    body: { saved_resources: { saved_leads: true } },
  });
  assert.match(calls[1].path, /offset=100/);
  assert.doesNotMatch(JSON.stringify(many), /Secret|ACwAA/);
  calls.length = 0;
  await readLeads(call(3), 'acc_1', { list: '123' });
  await readLeads(call(3), 'acc_1', { url: 'https://www.linkedin.com/sales/search/people?q=1' });
  assert.deepEqual(
    calls.map((c) => c.path),
    [
      'linkedin/sales-navigator/lead-lists/123?offset=0&limit=100',
      'linkedin/sales-navigator/search?offset=0&limit=100',
    ],
  );
  assert.equal((await readLeads(call(0, 0), 'acc_1', {})).leads.length, 0);
  await assert.rejects(readLeads(call(1), 'acc_1', { list: '../x' }), /one of your lists/);
  await assert.rejects(readLeads(call(1), 'acc_1', { url: 'https://evil.com' }), /linkedin\.com/);
  const [p] = suggestPersonas(many.leads);
  assert.equal(p.people, 200);
  assert.match(p.description, /11-50 employees; France/);
  const me = await readOwnProfile(
    (async () => ({
      first_name: 'A',
      last_name: 'B',
      headline: 'H',
      public_identifier: 'ab',
    })) as never,
    'acc_1',
  );
  assert.deepEqual(me, { slug: 'ab', name: 'A B', body: 'Name: A B\nHeadline: H' });
});

test('suggested customers and signals are proposals made from the company and its leads', () => {
  const d = demoData();
  const client = d.clients[0].id;
  const materials = [{ name: 'Website acme.com', body: 'We sell things' }];
  const groups = leadGroups([
    { name: 'CEO · Retail', people: 40, description: 'Company: Retail' },
    null,
  ]);
  const ask = askPersonas(d, client, materials, groups);
  assert.match(ask.content, /1\. CEO · Retail, 40 people/);
  assert.match(ask.content, /We sell things/);
  assert.throws(() => askPersonas(d, client, [], []), /website or collect/);
  assert.throws(() => askPersonas(d, 'nobody', materials, []), /Unknown client/);
  const good = { name: ' CEO at shops ', description: 'Pains: x', why: 'fits', group: 1 };
  assert.deepEqual(
    readPersonas({ personas: [good, { ...good, group: 9 }, { ...good, name: '' }] }, groups).map(
      (p) => [p.name, p.group],
    ),
    [
      ['CEO at shops', 1],
      ['CEO at shops', 0],
    ],
  );
  assert.throws(() => readPersonas({ personas: [] }, groups), /Describe one/);

  assert.throws(() => askSignals(d, client, [], {}), /what you sell first/);
  d.knowledge = { [client]: writtenKnowledge() };
  const signals = askSignals(d, client, [], { new_job: { weight: 3 } });
  assert.match(signals.content, /Fake offer/);
  assert.match(signals.content, /do not repeat: new_job/);
  assert.match(signals.system, /United States only if/);
  assert.deepEqual(
    readSignals({
      signals: [
        { id: 'new_job', strong: true, reason: 'r' },
        { id: 'new_job', strong: false, reason: 'again' },
        { id: 'invented', strong: true, reason: 'r' },
      ],
      own: [
        { name: ' Uses  X ', strong: false, reason: 'r' },
        { name: '', strong: true },
      ],
    }).map((s) => [s.id, s.name, s.weight]),
    [
      ['new_job', 'New job', 3],
      ['', 'Uses X', 1],
    ],
  );
});

test('an account report names the account and shows nothing of the platform', async () => {
  const r = JSON.parse(
    await readFile(new URL('./fixtures/daily-report.json', import.meta.url), 'utf8'),
  );
  r.engine.pilot_mode = true;
  assert.match(subject(r, 'Opti\r\nBcc: x'), /^Campaigns by Gershon\.AI - Opti Bcc: x - Daily/);
  assert.match(subject(r), /- Gershon Consulting -/);
  assert.match(html(r), /Pilot mode/);
  const own = html(r, { account: 'A <b>' });
  assert.doesNotMatch(own, /Pilot mode|A <b>/);
  assert.match(own, /A &lt;b&gt;/);
});

test('each report holds one account only, and goes where that account asked', async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const v = async (text: string) => (await db.query(text)).rows[0].v;
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key,email text,last_sign_in_at timestamptz,raw_user_meta_data jsonb);
    create table auth.sessions(user_id uuid,refreshed_at timestamp);
    create table auth.identities(user_id uuid, provider text, identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);`);
  for (const m of [
    '202611230001_campaign_workspace',
    '202611240001_campaign_engine',
    '202612170001_campaign_engine_live',
    '202612170002_campaign_engine_switch',
    '202612170003_campaign_engine_refusals',
    '202612170004_campaign_daily_report',
    '202612180001_campaign_engine_live_view',
    '202612240001_campaign_clients_live',
    '202612240003_campaign_activity',
    '202612240004_linkedin_sign_in',
    '202612250001_campaign_results',
    '202612250010_campaign_team',
    '202612260007_campaign_hidden',
    '202701010001_campaign_admin',
    '202701010040_campaign_client_reports',
  ])
    await db.exec(await readFile(`supabase/migrations/${m}.sql`, 'utf8'));
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const settings = (s: object) => `'${JSON.stringify({ settings: s })}'`;
  await db.exec(`
    insert into auth.users(id) values('${id(9)}');
    insert into campaign_workspaces(id,name,data) values
      ('${id(1)}','Gershon',${settings({ digest: true })}),
      ('${id(2)}','Opti',${settings({ digest: true, reportEmails: ['A@opti.com', 'bad', 'a@opti.com', 'x@y.com,z@y.com'] })}),
      ('${id(3)}','Off',${settings({ digest: false, reportEmails: ['a@off.com'] })}),
      ('${id(4)}','Not started',${settings({ digest: true, reportEmails: ['a@new.com'] })});
    insert into campaign_members(user_id,workspace_id,role) values('${id(9)}','${id(1)}','owner');
    insert into campaign_engine.platform_admins(user_id) values('${id(9)}');`);
  for (const n of [1, 2, 3])
    await db.exec(`
      insert into campaign_engine.sender_accounts(id,workspace_id,label,unipile_account_id,execution_mode) values('${id(n)}','${id(n)}','Sender ${n}','acc_${n}','live');
      insert into campaign_engine.campaigns(id,workspace_id,name,sender_account_id,status) values('${id(n)}','${id(n)}','Campaign ${n}','${id(n)}','running');
      insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,first_name) values('${id(n)}','${id(n)}','p${n}','P');`);
  assert.deepEqual(await v('select campaign_report_targets() v'), [
    { workspace: null, name: '', emails: [] },
    { workspace: id(2), name: 'Opti', emails: ['a@opti.com'] },
  ]);
  const all = await v('select campaign_engine_report() v');
  assert.equal(all.campaigns.length, 3);
  const own = await v(`select campaign_account_report(null,'${id(2)}') v`);
  assert.deepEqual(
    [own.campaigns.map((c: any) => c.name), own.senders.map((s: any) => s.label)],
    [['Campaign 2'], ['Sender 2']],
  );
  // Without an account it is empty, never the report of all accounts.
  assert.deepEqual((await v('select campaign_account_report(null,null) v')).campaigns, []);
  await db.exec('set role authenticated');
  await assert.rejects(db.query('select campaign_report_targets()'), /permission denied/);
  await assert.rejects(db.query('select campaign_engine_report()'), /permission denied/);
  await assert.rejects(db.query('select campaign_account_report(null,null)'), /permission denied/);
});
