import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('people invited elsewhere continue at their next message', { timeout: 120_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
  const v = async (s: string, p: unknown[] = []) => (await q(s, p))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
  `);
  for (const m of [
    '202611240001_campaign_engine',
    '202612170001_campaign_engine_live',
    '202612170002_campaign_engine_switch',
    '202612170003_campaign_engine_refusals',
    '202612260011_campaign_wait_until',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  const now = '2026-12-28T15:00:00Z';
  const w = randomUUID();
  await q("insert into public.campaign_workspaces values($1,'Fake Co','{}')", [w]);
  const s = await v(
    `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,execution_mode)
     values($1,'acc_fake','Fake','America/New_York','live') returning id v`,
    [w],
  );
  const steps = [
    { type: 'invite', invite_note: '' },
    { type: 'message', body: 'One' },
    { type: 'message', body: 'Two', delay_days: 1 },
    { type: 'message', body: 'Three', delay_days: 1 },
  ];
  const c = await v(
    `select public.campaign_engine_create_campaign($1,$2,'Fake',$3::jsonb,'{"accept_timeout_days":14}') v`,
    [w, s, JSON.stringify(steps)],
  );
  await q("update campaign_engine.campaigns set status='running',started_at=$2 where id=$1", [
    c,
    now,
  ]);
  const add = (
    slug: string,
    state: string,
    step: number,
    messaged: string | null = null,
    until: string | null = null,
  ) =>
    v(
      `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,provider_id,
         invite_sent_at,state,current_step,last_message_at,wait_until)
       values($1,$2,$3,$4,'2026-12-01T15:00:00Z',$5,$6,$7,$8) returning id v`,
      [w, c, slug, `ACoA_${slug}`, state, step, messaged, until],
    );
  const one = await add('one', 'messaging', 1, '2026-12-25T15:00:00Z');
  const two = await add('two', 'messaging', 2, '2026-12-25T15:00:00Z');
  const open = await add('open', 'invite_sent', 0, null, '2027-05-30T00:00:00Z');
  const old = await add('old', 'invite_sent', 0);
  const past = await add('past', 'invite_sent', 0, null, '2026-12-27T00:00:00Z');

  const plan = () => q('select public.campaign_engine_plan($1)', [now]);
  const state = (id: string) =>
    v('select state v from campaign_engine.campaign_contacts where id=$1', [id]);
  const next = async (id: string) =>
    (
      await q(
        `select st.body from campaign_engine.campaign_actions a
         join campaign_engine.campaign_steps st on st.id=a.step_id where a.contact_id=$1`,
        [id],
      )
    ).map((x: any) => x.body);
  await plan();
  assert.deepEqual(await next(one), ['Two']);
  assert.deepEqual(await next(two), ['Three']);
  assert.deepEqual(await next(open), []);
  assert.equal(await state(open), 'invite_sent');
  assert.equal(await state(old), 'invite_expired');
  assert.equal(await state(past), 'invite_expired');

  await q("select public.campaign_engine_event($1,'accepted',$2,'{}',$3)", [
    open,
    `accepted:${open}`,
    now,
  ]);
  await plan();
  assert.deepEqual(await next(open), ['One']);
  await db.close();
});
