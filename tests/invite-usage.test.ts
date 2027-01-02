import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { type InviteUsage, maximum, planOf, settingLine, share } from '../src/inviteUsage.ts';
import { rateTone, roomTone, TARGET, toneOf } from '../src/tone.ts';

const usage = (o: Partial<InviteUsage> = {}) =>
  ({ limit: 25, working_days: 5, plan: null, sales_navigator: false, ...o }) as InviteUsage;

test('the maximum follows the LinkedIn subscription', () => {
  assert.deepEqual(maximum('sales_navigator'), { today: 40, week: 200, month: 800 });
  assert.deepEqual(maximum('free'), { today: 20, week: 100, month: 400 });
  assert.deepEqual(maximum(null), maximum('free'), 'unknown gets the lower figures');
  assert.equal(planOf(usage()), null);
  assert.equal(planOf(usage({ sales_navigator: true })), 'sales_navigator');
  assert.equal(planOf(usage({ sales_navigator: true, plan: 'free' })), 'free', 'the user decides');
  assert.equal(planOf(usage({ plan: 'free' }), 'premium'), 'premium');
  assert.equal(planOf(usage({ plan: 'toString' })), null);
});

test('shares and the daily limit in words', () => {
  assert.equal(share(0, 200), '0%');
  assert.equal(share(1, 800), '<1%');
  assert.equal(share(4, 200), '2%');
  assert.equal(share(50, 40), '125%');
  assert.match(settingLine(usage(), 'sales_navigator'), /at most 125 a week \(63% of/);
  assert.match(settingLine(usage({ limit: 15, working_days: 7 }), 'free'), /at most 100 a week/);
  assert.match(settingLine(usage(), 'free'), /is 25, above the estimated maximum of 20 a day/);
});

test('red is not good, orange is almost, green is the target', () => {
  assert.deepEqual(
    [0, 4.9, 5, 9.9, 10, 40].map((p) => toneOf(p, 10)),
    ['bad', 'bad', 'near', 'near', 'good', 'good'],
  );
  assert.equal(rateTone(2, 13, TARGET.accepted), 'none', 'too few sends to judge');
  assert.equal(rateTone(0, 0, TARGET.accepted), 'none');
  assert.equal(rateTone(3, 58, TARGET.replied), 'near');
  assert.equal(roomTone(4, 200), 'bad');
  assert.equal(roomTone(125, 200), 'near');
  assert.equal(roomTone(200, 200), 'good');
  assert.equal(roomTone(201, 200), 'bad', 'over the maximum');
});

test('invitations used, in the database', { timeout: 180_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const v = async (text: string, params: unknown[] = []) => (await q(text, params))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key,email text,last_sign_in_at timestamptz,raw_user_meta_data jsonb);
    create table auth.sessions(user_id uuid,refreshed_at timestamp);
    create table auth.identities(user_id uuid, provider text, identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);`);
  const sql = (path: string) => readFile(new URL(`../supabase/${path}`, import.meta.url), 'utf8');
  for (const m of [
    '202611230001_campaign_workspace',
    '202611240001_campaign_engine',
    '202612170001_campaign_engine_live',
    '202612170002_campaign_engine_switch',
    '202612170003_campaign_engine_refusals',
    '202612180001_campaign_engine_live_view',
    '202612240001_campaign_clients_live',
    '202612240003_campaign_activity',
    '202612240004_linkedin_sign_in',
    '202612250001_campaign_results',
    '202612250010_campaign_team',
    '202612260007_campaign_hidden',
    '202701010001_campaign_admin',
  ])
    await db.exec(await sql(`migrations/${m}.sql`));
  // The two pieces of later migrations this one reads.
  await db.exec(`alter table campaign_engine.sender_accounts add column if not exists invites_hold_until timestamptz;
    create table campaign_engine.signal_checks(workspace_id uuid,finished_at timestamptz,error text);`);
  await db.exec(await sql('migrations/202701010020_campaign_invite_usage.sql'));
  await db.exec(await sql('migrations/202701010030_campaign_invite_days.sql'));

  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const spaces: string[] = [];
  for (const n of [1, 2]) {
    await q('insert into auth.users(id,email) values($1,$2)', [id(n), `p${n}@example.com`]);
    spaces.push(await v(`select public.campaign_engine_create_workspace($1) v`, [`Account ${n}`]));
    await q(
      `insert into public.campaign_members(user_id,workspace_id,role) values($1,$2,'owner')`,
      [id(n), spaces[n - 1]],
    );
    await q(
      `insert into campaign_engine.sender_accounts(id,workspace_id,unipile_account_id,label,daily_invite_limit,execution_mode)
        values($1,$2,$3,$4,25,'live')`,
      [id(n + 4), spaces[n - 1], `acc_${n}`, `Sender ${n}`],
    );
  }
  // Days before today, in the account's own time zone. The 7th and the 30th day are out.
  for (const [ago, sent] of [
    [0, 3],
    [6, 10],
    [7, 20],
    [29, 30],
    [30, 99],
  ])
    await q(
      `insert into campaign_engine.sender_daily_counters(workspace_id,sender_account_id,date,execution_mode,invites_sent)
        select workspace_id,id,(now() at time zone timezone)::date-$2::int,'live',$3
        from campaign_engine.sender_accounts where id=$1`,
      [id(5), ago, sent],
    );
  await q('insert into campaign_engine.signal_checks values($1,now(),null)', [spaces[0]]);
  await q(
    `update campaign_engine.sender_accounts set invites_hold_until=now()+interval '1 day' where id=$1`,
    [id(5)],
  );
  await q(
    `update public.campaign_workspaces set data=jsonb_build_object('settings',jsonb_build_object('linkedinPlans',jsonb_build_object($2::text,'premium'))) where id=$1`,
    [spaces[1], id(6)],
  );
  const as = async (who: number, text: string) => {
    await db.exec(
      `set test.uid='${who ? id(who) : ''}'; set role ${who ? 'authenticated' : 'anon'}`,
    );
    try {
      return await v(text);
    } finally {
      await db.exec('reset role');
    }
  };
  const own = await as(1, 'select public.campaign_invite_usage() v');
  assert.equal(own.length, 1, 'only the own workspace');
  assert.deepEqual([own[0].today, own[0].week, own[0].month], [3, 13, 63]);
  assert.equal(own[0].days.length, 30);
  assert.deepEqual([own[0].days[29].n, own[0].days[23].n, own[0].days[0].n], [3, 10, 30]);
  assert.equal(
    own[0].days.reduce((t: number, x: { n: number }) => t + x.n, 0),
    own[0].month,
  );
  assert.equal(own[0].sales_navigator, true);
  assert.ok(own[0].hold_until);
  const other = await as(2, 'select public.campaign_invite_usage() v');
  assert.deepEqual([other[0].today, other[0].month, other[0].plan], [0, 0, 'premium']);
  assert.equal(other[0].sales_navigator, false);
  assert.equal(other[0].hold_until, null);

  await assert.rejects(
    as(1, 'select public.campaign_admin_invite_usage() v'),
    /administrator only/,
  );
  await q('insert into campaign_engine.platform_admins(user_id) values($1)', [id(1)]);
  assert.equal((await as(1, 'select public.campaign_admin_invite_usage() v')).length, 2);
  await assert.rejects(as(0, 'select public.campaign_invite_usage() v'), /permission denied/);
  await assert.rejects(as(1, 'select campaign_engine.invite_usage(null) v'), /permission denied/);
});
