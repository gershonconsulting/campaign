import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { addOwn, choose, signals, statusLine } from '../src/signals.ts';
import { FILTERS, checkNext, memberKey } from '../supabase/functions/_shared/signals.ts';
import { UnipileError } from '../supabase/functions/_shared/unipile-v2.ts';

const sales = (key: string) => ({ id: `ACwA${key}xyz` });

test('choosing signals', () => {
  const c = addOwn(choose({}, 'new_job', 3), '  Uses   HubSpot ', 'ab');
  assert.deepEqual(c, {
    new_job: { weight: 3 },
    'own:ab': { weight: 1, name: 'Uses HubSpot' },
  });
  assert.equal(addOwn(c, 'uses hubspot', 'cd'), c, 'the same name is not added twice');
  assert.equal(addOwn(c, 'New job', 'cd'), c);
  assert.deepEqual(choose(c, 'own:ab', 3)['own:ab'], { weight: 3, name: 'Uses HubSpot' });
  assert.deepEqual(Object.keys(choose(c, 'new_job', 0)), ['own:ab']);
  assert.equal(statusLine('salesnav', undefined, 0), 'Needs a Sales Navigator lead list');
  assert.equal(statusLine('hand', undefined, 0), 'You mark it');
});

test('a member has the same key in Sales Navigator and on LinkedIn', () => {
  assert.equal(memberKey(sales('AABnN_QB')), 'AABnN_QB');
  assert.equal(memberKey({ id: 'ACoAAABnN_QBLB' }), 'AABnN_QB');
  assert.equal(
    memberKey({ id: '1', profile_url: 'https://www.linkedin.com/sales/lead/ACwAAABnN_QBwa,x' }),
    'AABnN_QB',
  );
  assert.equal(memberKey({ id: 'jane-doe' }), '');
});

test('one page is read per run', async () => {
  const next = { token: 't', account: 'acc_x', signal: 'new_job', list: '77', offset: 100 };
  const run = async (answer: unknown) => {
    const calls: [string, any][] = [];
    const rpc = async (name: string, args?: any) => {
      calls.push([name, args]);
      return name === 'campaign_signal_next' ? next : 1;
    };
    let asked: any;
    await checkNext(rpc, (async (_a: string, path: string, init: RequestInit) => {
      asked = { path, body: JSON.parse(String(init.body)) };
      if (answer instanceof Error) throw answer;
      return answer;
    }) as any);
    return { last: calls.at(-1)!, asked };
  };
  const { last, asked } = await run({
    data: [sales('AABnN_QB'), sales('BBBnN_QB')],
    total_count: 300,
  });
  assert.match(asked.path, /people\?offset=100&limit=100$/);
  assert.deepEqual(asked.body, { lead_list: { include: ['77'] }, changed_jobs: true });
  assert.deepEqual(last[1], {
    p_token: 't',
    p_people: ['AABnN_QB', 'BBBnN_QB'],
    p_next: 102,
    p_more: true,
  });
  assert.equal((await run({ data: [sales('AABnN_QB')], total_count: 101 })).last[1].p_more, false);
  assert.equal((await run({ data: [] })).last[1].p_more, false);
  // A search that ignored the list, or rows without a member id, never marks anyone.
  for (const bad of [
    { data: [sales('AABnN_QB')], total_count: 5_000_000 },
    { data: [{ id: '1' }] },
    { items: [] },
  ])
    assert.equal((await run(bad)).last[0], 'campaign_signal_failed');
  const busy = await run(new UnipileError(429, 'x', 'x', 900));
  assert.equal(busy.last[1].p_seconds, 900);
});

test('signals in the database', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
  const v = async (s: string, p: unknown[] = []) => (await q(s, p))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create table public.config(owner_key text,key text,value text);
    create table public.campaign_list_sources(workspace_id uuid,kind text,config jsonb);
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
    '202612260007_campaign_hidden',
    '202612260011_campaign_wait_until',
    '202612270020_campaign_signals',
    '202612270021_campaign_signals_fast',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  await q('update campaign_engine.engine_settings set pilot_mode=false,sending_enabled=true');
  const make = async (radar: string) => {
    const w = randomUUID(),
      u = randomUUID();
    await q("insert into public.campaign_workspaces values($1,$2,'{}')", [w, radar]);
    await q(
      "insert into public.campaign_members(user_id,workspace_id,role,radar_owner) values($1,$2,'owner',$3)",
      [u, w, radar],
    );
    await q(
      `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,daily_invite_limit,daily_message_limit,execution_mode)
       values($1,$2,'Fake','America/New_York',2,2,'live')`,
      [w, `acc_${radar}`],
    );
    return { w, u };
  };
  const one = await make('own1'),
    two = await make('own2');
  const as = (u: string) => q(`select set_config('test.uid',$1,false)`, [u]);
  const save = (c: unknown) => q('select public.campaign_signals_save($1)', [JSON.stringify(c)]);
  const leads = (signal = '', search = '') =>
    v('select public.campaign_signal_leads($1,$2) v', [signal, search]);
  const NOW = '2026-12-28T15:00:00Z';
  const next = () => v('select public.campaign_signal_next() v');
  const found = (n: any, people: string[], more = false) =>
    v('select public.campaign_signal_found($1,$2,$3,$4) v', [n.token, people, 100, more]);

  const c = await v(
    'select public.campaign_engine_create_campaign($1,(select id from campaign_engine.sender_accounts where workspace_id=$1),$2,$3,$4) v',
    [one.w, 'Fake campaign', JSON.stringify([{ type: 'invite', invite_note: '' }]), '{}'],
  );
  const people = ['AAAAAAAB', 'AAAAAABB', 'AAAAABBB'].map((k, i) => ({
    radar_prospect_id: `ACwA${k}zz`,
    linkedin_public_id: `fake-${i}`,
    first_name: `Person ${i}`,
    company: 'Fake Co',
  }));
  await v('select public.campaign_engine_import_contacts($1,$2) v', [c, JSON.stringify(people)]);
  const weights = () =>
    q(
      'select linkedin_public_id k,signal_weight w from campaign_engine.campaign_contacts order by 1',
    ).then((r) => r.map((x: any) => x.w));

  await t.test('nothing is assumed for a new user', async () => {
    await as(two.u);
    assert.deepEqual(await v('select public.campaign_signals() v'), {
      choices: {},
      lists: 0,
      counts: {},
      checks: {},
    });
    assert.equal(await next(), null);
    await assert.rejects(save({ new_job: { weight: 9 } }), /Invalid signals/);
    await assert.rejects(save({ 'own:x': { weight: 1 } }), /Invalid signals/);
  });

  await t.test('chosen signals are read from the lead list, quick ones first', async () => {
    await as(one.u);
    await save({ new_job: { weight: 3 }, posted: { weight: 1 }, funding: { weight: 1 } });
    assert.equal(await next(), null, 'no list, nothing to read');
    await q(
      "insert into public.config values('own1','salesnav_list_url','https://www.linkedin.com/sales/lists/people/123?sortOrder=X')",
    );
    let n = await next();
    assert.deepEqual([n.signal, n.list, n.offset, n.account], ['new_job', '123', 0, 'acc_own1']);
    assert.equal((await next()).signal, 'posted', 'a claimed check is not taken twice');
    await q("update campaign_engine.signal_checks set token=null where signal='posted'");
    assert.equal(await found(n, ['AAAAABBB', 'ZZZZZZZZ'], true), 1, 'strangers are not kept');
    n = await next();
    assert.deepEqual([n.signal, n.offset], ['new_job', 100], 'a check under way goes on');
    await found(n, []);
    assert.deepEqual(await weights(), [0, 0, 3]);
    assert.equal((await next()).signal, 'posted');
    const s = await v('select public.campaign_signals() v');
    assert.deepEqual(s.counts, { new_job: 1 });
    assert.equal(s.checks.new_job.reading, false);
  });

  await t.test('a pause in Radar stops the reading', async () => {
    await q('update campaign_engine.signal_checks set token=null');
    await q("insert into public.config values('own1','limits_pause_until','2999-01-01T00:00:00Z')");
    assert.equal(await next(), null);
    await q("delete from public.config where key='limits_pause_until'");
    assert.ok(await next());
  });

  await t.test('a signal by hand, only on own people', async () => {
    const { rows } = await leads('', 'person 1');
    assert.equal(rows.length, 1);
    await q("select public.campaign_signal_mark($1,'funding',true)", [rows[0].id]);
    assert.deepEqual(await weights(), [0, 1, 3]);
    assert.deepEqual(
      (await leads()).rows.map((r: any) => r.slug),
      ['fake-2', 'fake-1'],
    );
    assert.deepEqual((await leads('funding')).rows[0].signals, [{ id: 'funding', by_hand: true }]);
    await as(two.u);
    assert.equal((await leads('', 'person')).total, 0);
    await assert.rejects(
      q("select public.campaign_signal_mark($1,'funding',true)", [rows[0].id]),
      /Unknown person/,
    );
    await as(one.u);
  });

  await t.test('same grade: strongest signal first; a better grade still wins', async () => {
    await q(
      "update campaign_engine.campaign_contacts set priority=1 where linkedin_public_id='fake-0'",
    );
    await q('select public.campaign_engine_start($1,$2)', [c, NOW]);
    await q('delete from campaign_engine.campaign_actions');
    const order = [];
    for (let i = 0; i < 3; i++) {
      await q('select public.campaign_engine_plan($1,1)', [NOW]);
      order.push(
        await v(
          `select x.linkedin_public_id v from campaign_engine.campaign_actions a join campaign_engine.campaign_contacts x on x.id=a.contact_id order by a.created_at desc,a.id limit 1`,
        ),
      );
    }
    assert.deepEqual(order, ['fake-0', 'fake-2', 'fake-1']);
  });

  await t.test('a signal seen no more goes away; one by hand stays', async () => {
    await q(
      "update campaign_engine.signal_checks set next_at=now()-interval '1 day',token=null where signal='new_job'",
    );
    await q(
      "update campaign_engine.signal_checks set next_at=now()+interval '1 day' where signal='posted'",
    );
    const n = await next();
    assert.equal(n.signal, 'new_job');
    await found(n, []);
    assert.deepEqual(await weights(), [0, 1, 0]);
    await save({ new_job: { weight: 3 } });
    assert.deepEqual(await weights(), [0, 0, 0], 'a signal no longer chosen does not count');
  });

  await t.test('shared connections come from Radar', async () => {
    await q(
      "insert into public.targets(owner_key,lead_id,connection) values('own1','ACwAAAAAAAABzz','2nd')",
    );
    await save({ shared_connection: { weight: 1 } });
    assert.deepEqual(await weights(), [1, 0, 0]);
  });

  await t.test('screen, reader and database know the same signals', async () => {
    const read = await v('select campaign_engine.read_signals() v');
    assert.deepEqual([...read].sort(), Object.keys(FILTERS).sort());
    assert.deepEqual(
      signals
        .filter((s) => s.source === 'salesnav')
        .map((s) => s.id)
        .sort(),
      [...read].sort(),
    );
  });

  await t.test('year ranges use only the numbers Unipile accepts', () => {
    const ranges = Object.values(FILTERS)
      .flatMap((filter) => Object.values(filter))
      .filter(Array.isArray)
      .flat() as { min?: number; max?: number }[];
    assert.ok(ranges.length);
    for (const { min, max } of ranges) {
      assert.ok(min === undefined || [1, 3, 6, 10].includes(min), `min ${min}`);
      assert.ok(max === undefined || [1, 2, 5, 10].includes(max), `max ${max}`);
    }
  });

  await t.test('the installation gives Olivier every signal on the list', async () => {
    const sql = await readFile(
      new URL('../supabase/ops/install-signals.sql', import.meta.url),
      'utf8',
    );
    const chosen = JSON.parse(sql.match(/'(\{"us_hiring[\s\S]*?\}\})'/)![1]);
    assert.deepEqual(Object.keys(chosen).sort(), signals.map((s) => s.id).sort());
    await save(chosen);
  });
});
