import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { campaignNumber, keepNumber, nextNumber, withNumber } from '../src/numbering.ts';

test('campaign names carry their number first', () => {
  assert.equal(campaignNumber('34 - CC03'), 34);
  assert.equal(campaignNumber('21- CampBX'), 21);
  assert.equal(campaignNumber('3-step intro'), null);
  assert.equal(campaignNumber('Pilot 01'), null);
  assert.equal(nextNumber([]), 1);
  assert.equal(nextNumber(['9 - A', '73 - B', 'Pilot 99']), 74);
  assert.equal(withNumber('78 - A (copy)', 79), '79 - A (copy)');
  assert.equal(keepNumber('New name', '78 - Old'), '78 - New name');
  assert.equal(keepNumber('80 - New name', '78 - Old'), '80 - New name');
});

test('the engine numbers campaigns created without one', { timeout: 120_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const w = randomUUID(),
    other = randomUUID();
  await db.exec(`
    create role anon; create role authenticated;
    create schema campaign_engine;
    create table public.campaign_workspaces(id uuid primary key,data jsonb not null default '{}');
    create table campaign_engine.campaigns(workspace_id uuid,name text);
    create table campaign_engine.history_campaigns(workspace_id uuid,name text);
  `);
  await db.exec(
    await readFile(
      new URL('../supabase/migrations/202612250004_campaign_numbers.sql', import.meta.url),
      'utf8',
    ),
  );
  const add = async (ws: string, name: string) =>
    (
      await db.query('insert into campaign_engine.campaigns values($1,$2) returning name', [
        ws,
        name,
      ])
    ).rows[0].name;
  await db.query("insert into campaign_engine.history_campaigns values($1,'73 - Botdog')", [w]);
  assert.equal(await add(w, 'Pilot 01'), '74 - Pilot 01');
  assert.equal(await add(w, '28 - Bridges'), '28 - Bridges');
  await db.query('insert into public.campaign_workspaces values($1,$2)', [
    w,
    JSON.stringify({ campaigns: [{ name: '80 - App draft' }] }),
  ]);
  assert.equal(await add(w, 'Next'), '81 - Next');
  assert.equal(await add(other, 'First'), '1 - First');
  await db.close();
});
