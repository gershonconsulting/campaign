import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  applyDraft,
  emptyKnowledge,
  icpOutline,
  judge,
  knowledgeProblem,
  progress,
  sectionsOf,
  setText,
  statusOf,
} from '../src/knowledge.ts';
import { cleanText, officeXmlText } from '../src/materialText.ts';
import { validateCampaign, type Data } from '../src/model.ts';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import {
  askKnowledge,
  askMessages,
  readKnowledge,
  readMessages,
} from '../supabase/functions/_shared/writer.ts';
import { emptyWorkspace } from '../src/workspace.ts';
import { demoData } from './fixtures/workspace.ts';
import { confirmedKnowledge, writtenKnowledge } from './fixtures/knowledge.ts';

const at = '2026-12-25T10:00:00Z';
const status = (k: ReturnType<typeof emptyKnowledge>, id: string) =>
  statusOf(
    k,
    sectionsOf(k).find((s) => s.id === id)!,
  );
const draftCampaign = () => {
  const d: Data = structuredClone(demoData());
  const c = d.campaigns.find((x) => x.status === 'Draft') || d.campaigns[0];
  c.status = 'Draft';
  delete c.startedAt;
  d.knowledge = { [c.clientId]: confirmedKnowledge() };
  return { d, c, steps: c.steps.filter((s) => ['invite', 'message', 'inmail'].includes(s.type)) };
};

test('each section is confirmed separately, and an edit sends it back', () => {
  let k = writtenKnowledge();
  assert.equal(status(k, 'valueProp'), 'pending');
  assert.equal(status(k, 'competitive'), 'empty');
  assert.equal(judge(k, 'competitive', 'ok', '', 'T', at), k, 'nothing written, nothing confirmed');
  assert.equal(judge(k, 'valueProp', 'changes', ' ', 'T', at), k, 'changes need a comment');
  k = confirmedKnowledge();
  assert.deepEqual(progress(k), { ok: 2, total: 2 });
  assert.equal(status(setText(k, 'valueProp', 'Other offer'), 'valueProp'), 'pending');
  assert.equal(status(setText(k, 'valueProp', 'Other offer'), 'icp:a'), 'ok');
  const renamed = { ...k, icps: [{ ...k.icps[0], name: 'Fake CFO' }] };
  assert.equal(status(renamed, 'icp:a'), 'pending', 'who it is counts as much as the text');
  const blank = { ...k, icps: [{ id: 'b', name: 'X', description: icpOutline }] };
  assert.equal(status(blank, 'icp:b'), 'empty', 'an unfilled outline is not an answer');
});

test('no campaign starts, in the app or on the server, without a confirmed offer and target', () => {
  const { d, c } = draftCampaign();
  const good = d.knowledge![c.clientId];
  assert.doesNotMatch(validateCampaign(c, d).join(' '), /Knowledge|Brief/);
  delete d.knowledge;
  assert.match(validateCampaign(c, d)[0], /Write the value proposition/);
  assert.throws(() => compileCampaign(d, c.id), /Write the value proposition/);
  d.knowledge = { [c.clientId]: writtenKnowledge() };
  assert.match(knowledgeProblem(d, c.clientId), /Confirm the value proposition/);
  d.knowledge = { [c.clientId]: judge(good, 'valueProp', 'changes', 'Too vague', 'T', at) };
  assert.match(knowledgeProblem(d, c.clientId), /Correct the value proposition/);
  assert.match(knowledgeProblem(d, 'another-client'), /Write/, 'clients never cover each other');

  // With two customers the campaign must say which one, and that one must be confirmed.
  const two = {
    ...good,
    icps: [...good.icps, { id: 'b', name: 'Fake CFO', description: 'Costs' }],
  };
  d.knowledge = { [c.clientId]: two };
  assert.match(validateCampaign(c, d)[0], /Choose the ideal customer/);
  c.brief = { icpId: 'b', offer: '', ask: '' };
  assert.match(validateCampaign(c, d)[0], /Confirm "Fake CFO"/);
  c.brief.icpId = 'a';
  assert.doesNotMatch(validateCampaign(c, d).join(' '), /Knowledge|Brief/);
});

test('a draft from the material fills empty sections only and confirms nothing', () => {
  const draft = {
    valueProp: 'New',
    competitive: 'Rivals',
    icps: [{ name: 'N', description: 'D' }],
  };
  const kept = applyDraft(confirmedKnowledge(), draft, () => 'x');
  assert.equal(kept.valueProp, 'Fake offer');
  assert.deepEqual(kept.icps, confirmedKnowledge().icps);
  assert.deepEqual(kept.drafted, ['competitive']);
  const fresh = applyDraft(emptyKnowledge(), draft, () => 'x');
  assert.deepEqual(fresh.drafted, ['valueProp', 'competitive', 'icp:x']);
  assert.equal(progress(fresh).ok, 0);
  assert.deepEqual(setText(fresh, 'valueProp', 'Mine').drafted, ['competitive', 'icp:x']);
  assert.throws(
    () => readKnowledge({ valueProp: '', competitive: '', icps: [] }),
    /Nothing usable/,
  );
  assert.throws(() => askKnowledge(emptyWorkspace(), 'main', []), /Unknown client/);
});

test('the writer sees only the confirmed target and never a started campaign', () => {
  const { d, c } = draftCampaign();
  const k = d.knowledge![c.clientId];
  k.icps.push({ id: 'b', name: 'Fake CFO', description: 'Secret other target' });
  k.style = 'Unconfirmed style';
  c.brief = { icpId: 'a', offer: 'Fake pilot', ask: '' };
  const ask = askMessages(d, c.id, [{ name: 'Deck', body: 'Fake deck text' }]);
  assert.match(ask.content, /Fake offer/);
  assert.match(ask.content, /Fake pains/);
  assert.match(ask.content, /Fake deck text/);
  assert.match(ask.content, /Fake pilot/);
  assert.doesNotMatch(ask.content, /Secret other target|Unconfirmed style/);
  c.brief.icpId = 'b';
  assert.throws(() => askMessages(d, c.id, []), /Confirm "Fake CFO"/);
  c.brief.icpId = 'a';
  c.status = 'Running';
  assert.throws(() => askMessages(d, c.id, []), /draft campaign only/);
});

test('texts that could not be sent are dropped', () => {
  const { d, c, steps } = draftCampaign();
  const answer = (text: string, stepId = steps[0].id) => ({
    messages: [{ stepId, text, reason: 'Fits', sources: ['Value proposition', 'Made up'] }],
  });
  const read = (a: unknown) => readMessages(d, c.id, [], a);
  steps[0].type = 'invite';
  const [good] = read(answer('Hi {{firstName | there}}, short note'));
  assert.equal(good.stepId, steps[0].id);
  assert.deepEqual(good.sources, ['Value proposition'], 'invented sources are not shown');
  for (const bad of [
    'x'.repeat(301),
    'See https://example.com',
    'Hi {{firstName}}',
    'Hi {{salary | you}}',
    'Hi {{firstName | there}',
    '  ',
  ])
    assert.throws(() => read(answer(bad)), /not usable/, bad.slice(0, 30));
  assert.throws(() => read(answer('Fine', 'unknown-step')), /not usable/);
});

test('documents become clean text, or a clear refusal', () => {
  assert.equal(
    officeXmlText(
      '<w:p><w:t>A &amp;lt; B</w:t><w:tab/><w:t xml:space="preserve">C</w:t></w:p><a:p><a:t>D&#233;</a:t></a:p>',
    ),
    'A &lt; B C\nDé',
  );
  assert.equal(cleanText(`${'word '.repeat(20)}\r\n\r\n\r\n\r\nend`).includes('\n\nend'), true);
  assert.throws(() => cleanText('  \n '), /No text could be read/);
  assert.throws(() => cleanText('x'.repeat(60001)), /60,001 characters/);
});

const owner = '00000000-0000-4000-8000-000000000001';
const other = '00000000-0000-4000-8000-000000000002';
async function database() {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
    create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.member')::uuid $$;
    grant usage on schema auth to authenticated;
    create table public.users(email text,owner_key text);
    create table public.targets(owner_key text,grade text,selected boolean);
    create table public.config(owner_key text,key text,value text);`);
  for (const m of [
    '202611230001_campaign_workspace',
    '202612260001_campaign_save_fix',
    '202612260002_campaign_materials',
    '202612260003_campaign_radar_status',
    '202612270001_campaign_persona_leads',
  ])
    await db.exec(await readFile(`supabase/migrations/${m}.sql`, 'utf8'));
  await db.exec(`alter table campaign_members add column radar_owner text;
    insert into auth.users values('${owner}','one@example.com',now()),('${other}','two@example.com',null);
    insert into campaign_workspaces(id,name) values('${owner}','Fake'),('${other}','Other');
    insert into campaign_members values('${owner}','${owner}','owner'),('${other}','${other}','owner');
    set role authenticated;`);
  const as = (id: string) => db.exec(`set test.member='${id}'`);
  await as(owner);
  return { db, as };
}

test('saving from the app works and keeps knowledge', async () => {
  const { db } = await database();
  const save = (data: unknown, revision: number) =>
    db.query('select campaign_save($1::jsonb,$2)', [JSON.stringify(data), revision]);
  const data = { ...emptyWorkspace(), knowledge: { main: confirmedKnowledge() } };
  await save(data, 0);
  const r = await db.query<any>('select campaign_snapshot() s');
  assert.deepEqual(r.rows[0].s.data.knowledge.main, confirmedKnowledge());
  await assert.rejects(save(data, 0), /another session/);

  // The repaired check still protects started campaigns.
  const started = {
    ...data,
    campaigns: [{ id: 'a', status: 'Running', startedAt: 'x', steps: [] }],
  };
  await db.exec('reset role');
  await db.query('update campaign_workspaces set data=$1::jsonb where id=$2', [
    JSON.stringify(started),
    owner,
  ]);
  await db.exec('set role authenticated');
  await assert.rejects(save(data, 1), /Archive started campaigns/);
  await save(started, 1);
});

test('marketing material stays inside its workspace and its limits', async () => {
  const { db, as } = await database();
  const add = (body: string) =>
    db.query<any>('select campaign_material_add($1,$2,$3) id', ['main', 'Deck', body]);
  const { id } = (await add('x'.repeat(50000))).rows[0];
  await assert.rejects(add('short'), /check constraint/);
  for (let i = 0; i < 3; i++) await add('x'.repeat(50000));
  await assert.rejects(add('x'.repeat(50)), /200,000 characters/);
  await assert.rejects(db.exec('delete from campaign_materials'), /permission denied/);
  await as(other);
  assert.equal((await db.query('select id from campaign_materials')).rows.length, 0);
  await assert.rejects(db.query('select campaign_material_remove($1)', [id]), /not found/);
  await as(owner);
  await db.query('select campaign_material_remove($1)', [id]);
  assert.equal((await db.query('select id from campaign_materials')).rows.length, 3);
  await db.exec(`reset role; update campaign_members set role='viewer'; set role authenticated`);
  await assert.rejects(add('x'.repeat(50)), /operator access/);
});

test('Radar is connected by the administrator or a verified email, never by a guess', async () => {
  const { db, as } = await database();
  const status = async () => (await db.query<any>('select campaign_radar_status() s')).rows[0].s;
  await db.exec(`reset role; insert into public.users values('one@example.com','r1'),('two@example.com','r2');
    insert into targets values('r1','A',true),('r1','A+',null),('r1','B',true),('r1','A',false),('r2','A',true);
    set role authenticated`);
  assert.deepEqual(await status(), { connected: true, prospects: 3, top: 2 });
  await as(other);
  assert.equal((await status()).connected, false, 'this email is not verified');
  await db.exec(
    `reset role; update campaign_members set radar_owner='r2' where user_id='${other}'; set role authenticated`,
  );
  assert.deepEqual(await status(), { connected: true, prospects: 1, top: 1 });
});

test('recommended leads reach only their own member, without names', async () => {
  const { db, as } = await database();
  const read = async () => (await db.query<any>('select campaign_persona_leads() s')).rows[0].s;
  const lead = { title: 'CEO', industry: 'Insurance', size: '11-50', geo: 'France' };
  const saved = (l: object) => JSON.stringify({ at: '2026-12-20T00:00:00Z', leads: [l] });
  await db.exec('reset role');
  await db.query(
    `insert into config values('r1','recommended_leads',$1),('r2','recommended_leads','not json')`,
    [saved({ ...lead, name: 'Fake Person', company: 'Fake Co', urn: 'x' })],
  );
  await db.exec(`insert into public.users values('one@example.com','r1'),('two@example.com','r2');
    set role authenticated`);
  assert.deepEqual(await read(), { connected: true, at: '2026-12-20T00:00:00Z', leads: [lead] });
  await as(other);
  assert.deepEqual(await read(), { connected: false, at: null, leads: [] }, 'email not verified');
  await db.exec(
    `reset role; update campaign_members set radar_owner='r2' where user_id='${other}'; set role authenticated`,
  );
  assert.deepEqual(await read(), { connected: true, at: null, leads: [] }, 'unreadable is empty');
  await as('00000000-0000-4000-8000-000000000009');
  await assert.rejects(read(), /No Campaign workspace membership/);
  await db.exec('reset role; set role anon');
  await assert.rejects(read(), /permission denied/);
});
