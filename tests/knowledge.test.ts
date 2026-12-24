import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import {
  emptyKnowledge,
  knowledgeProblem,
  missingFields,
  setField,
  validateKnowledge,
  type Knowledge,
} from '../src/knowledge.ts';
import { validateCampaign } from '../src/model.ts';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import { emptyWorkspace } from '../src/workspace.ts';
import { demoData } from './fixtures/workspace.ts';

const complete = (): Knowledge =>
  [
    ['knowledge.value_prop', 'Fake value'],
    ['icp.industries', 'Fake industry'],
    ['icp.size_geo', '10-99 staff, Europe'],
    ['icp.personas', 'CEO'],
  ].reduce((k, [key, value]) => setField(k, key, value), emptyKnowledge());

test('value proposition and ICP are required; blanks do not count', () => {
  assert.equal(missingFields(emptyKnowledge()).length, 4);
  assert.equal(missingFields(setField(emptyKnowledge(), 'icp.personas', '   ')).length, 4);
  assert.equal(missingFields(complete()).length, 0);
});
test('validation needs a complete record, ours comes before the client, an edit cancels both', () => {
  const empty = emptyKnowledge();
  assert.equal(validateKnowledge(empty, 'internal', '2026-12-24'), empty);
  const k = complete();
  assert.equal(validateKnowledge(k, 'client', '2026-12-24').knowledge_status, 'draft');
  const ours = validateKnowledge(k, 'internal', '2026-12-24');
  assert.equal(ours.knowledge_status, 'validated_internal');
  const theirs = validateKnowledge(ours, 'client', '2026-12-26');
  assert.equal(theirs.knowledge_status, 'validated_client');
  assert.equal(theirs.knowledge_validated_internal_at, '2026-12-24');
  assert.equal(setField(theirs, 'icp.personas', 'CEO '), theirs, 'same text keeps the validation');
  const edited = setField(theirs, 'icp.personas', 'COO');
  assert.equal(edited.knowledge_status, 'draft');
  assert.equal(edited.knowledge_validated_client_at, null);
});
test('no campaign starts, in the app or on the server, without validated knowledge', () => {
  const d = demoData();
  const c = d.campaigns[2];
  c.status = 'Draft';
  delete d.knowledge;
  assert.match(validateCampaign(c, d)[0], /Complete the Knowledge page/);
  assert.throws(() => compileCampaign(d, c.id), /Complete the Knowledge page/);
  d.knowledge = { [c.clientId]: complete() };
  assert.match(knowledgeProblem(d, c.clientId), /Validate/);
  d.knowledge[c.clientId] = validateKnowledge(complete(), 'internal', '2026-12-24');
  assert.equal(knowledgeProblem(d, c.clientId), '');
  assert.doesNotMatch(validateCampaign(c, d).join(' '), /Knowledge/);
  assert.match(
    knowledgeProblem(d, 'another-client'),
    /Complete/,
    'one client never covers another',
  );
});
test('saving from the app works and keeps knowledge', async () => {
  const db = new PGlite();
  const u = '00000000-0000-4000-8000-000000000001';
  await db.exec(`create role anon; create role authenticated; create role service_role;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select '${u}'::uuid $$;`);
  for (const m of ['202611230001_campaign_workspace', '202612250003_campaign_save_fix'])
    await db.exec(await readFile(`supabase/migrations/${m}.sql`, 'utf8'));
  await db.exec(`insert into auth.users values('${u}');
    insert into campaign_workspaces(id,name) values('${u}','Fake');
    insert into campaign_members values('${u}','${u}','owner');
    set role authenticated;`);
  const save = (data: unknown, revision: number) =>
    db.query('select campaign_save($1::jsonb,$2)', [JSON.stringify(data), revision]);
  const data = { ...emptyWorkspace(), knowledge: { main: complete() } };
  await save(data, 0);
  const r = await db.query<any>('select campaign_snapshot() s');
  assert.deepEqual(r.rows[0].s.data.knowledge.main, complete());
  await assert.rejects(save(data, 0), /another session/);

  // The repaired check still protects started campaigns.
  const started = {
    ...data,
    campaigns: [{ id: 'a', status: 'Running', startedAt: 'x', steps: [] }],
  };
  await db.exec('reset role');
  await db.query('update campaign_workspaces set data=$1::jsonb', [JSON.stringify(started)]);
  await db.exec('set role authenticated');
  await assert.rejects(save(data, 1), /Archive started campaigns/);
  await save(started, 1);
});
