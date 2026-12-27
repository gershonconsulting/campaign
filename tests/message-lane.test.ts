import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Message-only campaigns next to invitations', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
  const v = async (s: string, p: unknown[] = []) => (await q(s, p))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
    create table public.targets(owner_key text,lead_id text,linkedin_url text,first_name text,last_name text,company text,title text,grade text,connection text,botdog_pushed timestamptz);
    create table public.bridges(owner_key text,urn text,linkedin_url text,name text,source text,title text,connection text,active boolean,botdog_pushed timestamptz);
  `);
  for (const m of [
    '202611240001_campaign_engine',
    '202612170001_campaign_engine_live',
    '202612170002_campaign_engine_switch',
    '202612170003_campaign_engine_refusals',
    '202612180001_campaign_engine_live_view',
    '202612240001_campaign_clients_live',
    '202612240003_campaign_activity',
    '202612250001_campaign_results',
    '202612250002_campaign_radar_feed',
    '202612270030_campaign_message_lane',
    '202612270040_campaign_lane_start',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  await q('update campaign_engine.engine_settings set pilot_mode=false,sending_enabled=true');
  const NOW = '2026-12-28T15:00:00Z'; // a Monday, 10:00 in New York
  await db.exec(
    `alter table campaign_engine.campaign_actions alter column created_at set default '${NOW}'`,
  );
  const w = randomUUID();
  await q("insert into public.campaign_workspaces values($1,'Fake Co','{}')", [w]);
  const s = await v(
    `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,daily_invite_limit,daily_message_limit,execution_mode)
     values($1,'acc_fake','Fake','America/New_York',5,20,'live') returning id v`,
    [w],
  );
  const create = (name: string, steps: unknown[], settings: unknown) =>
    v('select public.campaign_engine_create_campaign($1,$2,$3,$4,$5) v', [
      w,
      s,
      name,
      JSON.stringify(steps),
      JSON.stringify(settings),
    ]);
  const load = (c: string, people: unknown[]) =>
    v('select public.campaign_engine_import_contacts($1,$2) v', [c, JSON.stringify(people)]);
  const plan = (now = NOW) => q('select public.campaign_engine_plan($1)', [now]);
  const people = (p: string, n: number) =>
    Array.from({ length: n }, (_, i) => ({ linkedin_public_id: `${p}-${i}` }));
  const lookups = (c: string) =>
    v(
      "select count(*)::int v from campaign_engine.campaign_actions where campaign_id=$1 and type='lookup'",
      [c],
    );
  const act = (sql: string, c: string) =>
    q(
      `update campaign_engine.campaign_contacts set ${sql} where campaign_id=$1 and state='queued' and id in
        (select contact_id from campaign_engine.campaign_actions where type='lookup' and status='pending')`,
      [c],
    );
  const done = () => q("update campaign_engine.campaign_actions set status='done'");
  const invites = await create('Invitations', [{ type: 'invite', invite_note: '' }], {});
  const messages = await create('Messages', [{ type: 'message', body: 'Hi' }], {});
  await load(invites, people('inv', 200));
  await load(messages, people('msg', 200));

  await t.test('invitations alone keep their stock', async () => {
    await q('select public.campaign_engine_start($1,$2)', [invites, NOW]);
    await plan();
    assert.equal(await lookups(invites), 5);
    await act("state='looked_up'", invites);
    await done();
    await plan();
    assert.equal(await lookups(invites), 5, 'full stock: no more lookups');
  });

  await t.test('a full invitation stock does not hold back messages', async () => {
    await q('select public.campaign_engine_start($1,$2)', [messages, NOW]);
    await plan();
    assert.equal(await lookups(messages), 10);
    await act("state='connected',connected_at=now()", messages);
    await done();
    await plan();
    assert.equal(await lookups(messages), 10, 'nobody new until the first ten are written to');
  });

  await t.test('messages never use the lookups invitations need, nor the reverse', async () => {
    await q('update campaign_engine.campaign_contacts set priority=1 where campaign_id=$1', [
      messages,
    ]);
    for (let i = 0; i < 12; i++) {
      await q(
        "update campaign_engine.campaign_contacts set state='finished' where state in ('connected','looked_up')",
      );
      await act("state='finished'", messages);
      await act("state='finished'", invites);
      await done();
      await plan();
    }
    assert.equal(await lookups(messages), 20, 'the daily message limit');
    assert.equal(await lookups(invites), 5, 'the rest of the daily total stays with invitations');
  });

  await t.test('a campaign scheduled for later takes no share before it starts', async () => {
    await q('delete from campaign_engine.campaign_actions');
    await q("update campaign_engine.campaign_contacts set state='finished' where campaign_id=$1", [
      messages,
    ]);
    const later = await create('Later', [{ type: 'message', body: 'Hi' }], {});
    await load(later, people('later', 20));
    await q('select public.campaign_engine_start($1,$2)', [later, '2027-01-04T14:00:00Z']);
    const lane = (c: string) => v('select campaign_engine.lookup_lane($1,$2) v', [c, NOW]);
    await q(
      `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,scheduled_for,idempotency_key)
       select workspace_id,campaign_id,id,$2,'lookup',next_action_at,id||':lookup:lookup' from campaign_engine.campaign_contacts where campaign_id=$1 limit 12`,
      [later, s],
    );
    assert.equal(await lane(invites), true);
    assert.equal(await lane(messages), true, 'its waiting lookups are not in the stock');
    assert.equal(await lane(later), false, 'nothing is reserved before it starts');
    const before = await lookups(later);
    await plan();
    assert.equal(await lookups(later), before, 'the planner adds nothing before the start');
    const first = '2027-01-04T15:00:00Z';
    await q("update campaign_engine.campaign_actions set status='done' where campaign_id=$1", [
      later,
    ]);
    const open = () => v('select campaign_engine.lookup_lane($1,$2) v', [later, first]);
    assert.equal(await open(), true, 'the lane opens on its first day');
    await q(
      `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,status,scheduled_for,idempotency_key)
       select workspace_id,campaign_id,id,$2,'lookup','done',$3,id||':due' from campaign_engine.campaign_contacts where campaign_id=$1 limit 8`,
      [later, s, first],
    );
    assert.equal(await open(), false, '12 + 8 lookups due that day reach the limit of 20');
  });
});
