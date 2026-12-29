import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { planText } from '../src/billing.ts';

test('the plan is said in one sentence', () => {
  const base = { renews: null, ends: null, admin: false };
  assert.match(planText({ ...base, plan: 'free' }), /nothing to pay/);
  assert.equal(
    planText({ ...base, plan: 'paid', renews: '2027-01-29T12:00:00Z' }),
    '$200 a month. Renews on January 29, 2027.',
  );
  assert.equal(
    planText({ ...base, plan: 'paid', ends: '2027-01-29T12:00:00Z' }),
    'Paid until January 29, 2027, then free.',
  );
});

test('a person reads only their own plan', { timeout: 120_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  // Only the columns the function reads; the real tables come from the migrations of both apps.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.users(owner_key text, is_admin boolean, status text);
    create table public.campaign_members(user_id uuid, role text, radar_owner text);
    create table public.campaign_team(id uuid, user_id uuid);
    create table public.billing_users(product text, person_ref text, livemode boolean,
      subscription_status text, period_end timestamptz, ends_at timestamptz);
    insert into public.users values ('A',true,'active'),('B',false,'active'),('C',true,'suspended');
    insert into public.campaign_members values ('${id(1)}','owner','A'),('${id(2)}','owner','B'),
      ('${id(3)}','admin','A'),('${id(5)}','owner','C');
    insert into public.campaign_team values ('${id(9)}','${id(3)}'),('${id(8)}','${id(4)}');`);
  await db.exec(
    await readFile(
      new URL('../supabase/migrations/202612290020_campaign_my_plan.sql', import.meta.url),
      'utf8',
    ),
  );
  const plan = async (n: number | null) => {
    await db.exec(`reset role; set test.uid='${n ? id(n) : ''}'; set role authenticated;`);
    return (await db.query('select public.campaign_my_plan() v')).rows[0].v;
  };
  const row = async (ref: string, live: boolean, status: string) => {
    await db.exec('reset role;');
    await db.query(
      `insert into public.billing_users values ('campaign',$1,$2,$3,'2027-01-29T12:00:00Z',null)`,
      [ref, live, status],
    );
  };
  const free = { plan: 'free', renews: null, ends: null, admin: false };

  // Nobody has a row: everybody is free. Only an active Radar administrator gets the link.
  assert.deepEqual(await plan(1), { ...free, admin: true });
  for (const n of [2, 3, 4, 5]) assert.deepEqual(await plan(n), free);
  await assert.rejects(plan(null), /Sign in first/);
  await assert.rejects(plan(7), /membership/);

  // Paid by one person changes nothing for the others. A helper is found by their invitation.
  await row(`team:${id(8)}`, true, 'active');
  assert.equal((await plan(4)).plan, 'paid');
  assert.ok((await plan(4)).renews);
  assert.equal((await plan(3)).plan, 'free');
  // Waiting, ended and test payments are not shown to a client.
  await row(`team:${id(9)}`, true, 'canceled');
  await row(`member:${id(2)}`, false, 'active');
  await row(`member:${id(1)}`, false, 'active');
  assert.equal((await plan(3)).plan, 'free');
  assert.equal((await plan(2)).plan, 'free');
  assert.equal((await plan(1)).plan, 'paid');

  await assert.rejects(db.query('select * from public.billing_users'), /permission denied/);
  await db.exec('reset role; set role anon;');
  await assert.rejects(db.query('select public.campaign_my_plan()'), /permission denied/);
});
