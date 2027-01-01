import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buckets,
  conversationLink,
  followUpStatus,
  inCommon,
  rate,
  runningNow,
  shownStatus,
  sum,
  verdict,
  visible,
  type ResultCampaign,
} from '../src/results.ts';

test('a follow-up link opens the exact conversation, else the profile, and says which', () => {
  assert.deepEqual(conversationLink({ thread: 'CLASSIC_2-ZmFrZQ==', slug: 'fake' }), {
    label: 'Open conversation',
    url: 'https://www.linkedin.com/messaging/thread/2-ZmFrZQ==/',
  });
  const profile = { label: 'Open profile', url: 'https://www.linkedin.com/in/jos%C3%A9/' };
  for (const thread of [null, 'CLASSIC_2-x/../../evil?'])
    assert.deepEqual(conversationLink({ thread, slug: 'josé' }), profile);
});

test('hidden campaigns leave the screens with their numbers', () => {
  const c = (id: string, source: string, hidden?: boolean) => ({ id, source, hidden }) as any;
  const day = (c: string) => ({ c, d: '2026-12-25', i: 1, a: 0, m: 0, r: 0 });
  const seen = (campaigns: any[]) => {
    const r = visible({ generated_at: '', campaigns, daily: campaigns.map((x) => day(x.id)) });
    assert.deepEqual(
      r.daily.map((d) => d.c),
      r.campaigns.map((x) => x.id),
    );
    return r.campaigns.map((x) => x.id).join();
  };
  assert.equal(seen([c('a', 'campaign', false), c('b', 'campaign', true)]), 'a');
  assert.equal(seen([c('a', 'campaign'), c('b', 'botdog')]), 'a', 'before the migration');
  assert.equal(seen([c('b', 'botdog', false)]), 'b', 'can be shown again');
});

test('a reply is to follow up for 30 days unless marked done', () => {
  const now = new Date('2026-12-24T12:00:00Z');
  const p = (at: string, done = false) => ({ at, done }) as any;
  assert.equal(followUpStatus(p('2026-11-25T12:00:00Z'), now), 'todo');
  assert.equal(followUpStatus(p('2026-11-23T12:00:00Z'), now), 'older');
  assert.equal(followUpStatus(p('2026-12-24T12:00:00Z', true), now), 'done');
});

test('running campaigns leave out the ones that start later, and share one success rate', () => {
  const now = new Date('2026-12-28T17:00:00Z');
  const c = (status: string, started_at: string | null, messages: number, replies: number) =>
    ({ status, started_at, messages, replies }) as ResultCampaign;
  const all = [
    c('running', '2026-12-25T15:00:00Z', 5, 1),
    c('running', '2026-12-28T16:00:00Z', 15, 2),
    c('running', '2027-01-04T13:30:00Z', 0, 0),
    c('completed', '2026-12-17T17:00:00Z', 24, 24),
    c('draft', null, 0, 0),
  ];
  const r = runningNow(all, now);
  assert.equal(r.list.length, 2);
  assert.equal(r.scheduled, 1);
  assert.equal(r.success, '15%');
  assert.equal(shownStatus(all[2], new Date('2027-01-05T00:00:00Z')), 'running');
  assert.equal(shownStatus(all[4], now), 'draft');
  assert.equal(runningNow([], now).success, '–');
});

test('periods, bars and rates', () => {
  const daily = [
    { c: 'x', d: '2026-12-01', i: 10, a: 4, m: 4, r: 1 },
    { c: 'x', d: '2026-12-08', i: 5, a: 1, m: 2, r: 0 },
    { c: 'y', d: '2026-12-08', i: 1, a: 0, m: 0, r: 0 },
  ];
  assert.deepEqual(sum(daily, '2026-12-02'), { i: 6, a: 1, m: 2, r: 0 });
  assert.deepEqual(sum(daily, '', '9999', 'x'), { i: 15, a: 5, m: 6, r: 1 });
  assert.equal(buckets(daily, '2026-12-01', '2026-12-08').length, 8);
  const weeks = buckets(daily, '2026-10-01', '2026-12-08');
  assert.equal(weeks.at(-1)!.key, '2026-12-07');
  assert.equal(
    weeks.reduce((s, b) => s + b.i, 0),
    16,
    'no send is lost when grouping',
  );
  assert.equal(buckets(daily, '2026-01-01', '2026-12-08').length, 12);
  assert.equal(rate(243, 543), '44.8%');
  assert.equal(rate(0, 0), '–');
});

test('people in common: only known invitations count, per period and campaign', () => {
  const shared = [
    { c: 'x', d: '2026-12-01', k: 2, s: 30, w: 2 },
    { c: 'x', d: '2026-12-08', k: 2, s: 1, w: 1 },
    { c: 'y', d: '2026-12-08', k: 1, s: 0, w: 0 },
  ];
  assert.deepEqual(inCommon(shared), { known: 5, average: '6.2', withAny: '60%' });
  assert.deepEqual(inCommon(shared, '2026-12-02', '2026-12-31', 'x'), {
    known: 2,
    average: '0.5',
    withAny: '50%',
  });
  assert.deepEqual(inCommon(undefined), { known: 0, average: '–', withAny: '–' });
});

test('the sentence compares with the average and warns about small numbers', () => {
  const c = (o: Partial<ResultCampaign>) =>
    ({ invites: 0, accepted: 0, messages: 0, replies: 0, ...o }) as ResultCampaign;
  const a = c({ invites: 100, accepted: 40, messages: 40, replies: 4 });
  const b = c({ messages: 10, replies: 1 });
  assert.match(verdict(a, [a, b]), /40% of invitations accepted \(your average is 40%\)/);
  assert.match(verdict(b, [a, b]), /Too few sends/);
  assert.match(verdict(c({}), [a]), /Nothing has been sent/);
});

test('campaign results in the database', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const v = async (text: string, params: unknown[] = []) => (await q(text, params))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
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
    '202612250030_campaign_botdog_chats',
    '202612260007_campaign_hidden',
    '202612260020_campaign_messages',
    '202612270010_campaign_people_in_common',
    '202612280020_campaign_personas',
    '202701010010_campaign_person_text_status',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    const keys = Object.keys(args);
    return v(
      `select public.${name}(${keys.map((k, i) => `${k}=>$${i + 1}`).join(',')}) v`,
      keys.map((k) =>
        typeof args[k] === 'object' && !(k === 'p_ids') ? JSON.stringify(args[k]) : args[k],
      ),
    );
  };
  const make = async (name: string, owner: string | null) => {
    const w = await rpc('campaign_engine_create_workspace', { p_name: name }),
      u = randomUUID();
    await q(
      'insert into public.campaign_members(user_id,workspace_id,radar_owner) values($1,$2,$3)',
      [u, w, owner],
    );
    return { w, u };
  };
  const one = await make('Client One', 'own1'),
    two = await make('Client Two', null);
  await q(`insert into public.config values('own1','botdog_api_key','fake-key')`);
  const as = (u: string) => q(`select set_config('test.uid',$1,false)`, [u]);

  const s = await rpc('campaign_engine_attach_sender', {
    p_workspace: one.w,
    p_account: 'acc_fake',
    p_name: 'Fake Sender',
  });
  const c = await v('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
    one.w,
    s,
    'Own campaign',
    JSON.stringify([{ type: 'message', body: 'Hello {{first_name|there}}' }]),
  ]);
  await q('select public.campaign_engine_import_contacts($1,$2)', [
    c,
    JSON.stringify([
      { linkedin_public_id: 'fake-1', first_name: 'Fake1', last_name: 'Person' },
      { linkedin_public_id: 'fake-2', first_name: 'Fake2' },
    ]),
  ]);
  const ct = await v(
    `update campaign_engine.campaign_contacts set state='finished',chat_id='CLASSIC_2-abc',last_message_at=now()-interval '1 day' where linkedin_public_id='fake-1' returning id v`,
  );

  await t.test('a reply is recorded without its text', async () => {
    assert.equal(
      await rpc('campaign_engine_reply', {
        p_contact: ct,
        p_chat: 'CLASSIC_2-abc',
        p_message: 'm1',
        p_text: 'private words',
        p_at: '2026-12-24T10:00:00Z',
      }),
      true,
    );
    const dump = JSON.stringify([
      await q('select * from campaign_engine.inbox_messages'),
      await q('select * from campaign_engine.campaign_events'),
    ]);
    assert.ok(!dump.includes('private words'));
    await assert.rejects(q(`update campaign_engine.inbox_messages set text='x'`), /inbox_no_text/);
  });

  const old = '11111111-1111-4111-8111-111111111111';
  // An earlier campaign as it was copied, with an empty day.
  const earlier = { p_workspace: one.w, p_campaign: old };
  await rpc('campaign_history_list', {
    p_workspace: one.w,
    p_campaigns: [{ id: old, name: 'Old one', status: 'completed', created_at: '2026-12-01' }],
  });
  await rpc('campaign_history_save', {
    ...earlier,
    p_stats: { contacts: 50, invites: 20, accepted: 8, messages: 8, replies: 2 },
    p_daily: [
      { date: '2026-12-02', invites: 20, accepted: 8, messages: 8, replies: 2 },
      { date: '2026-12-03', invites: 0, accepted: 0, messages: 0, replies: 0 },
    ],
  });
  await rpc('campaign_history_steps', {
    ...earlier,
    p_steps: [{ type: 'message', hours: 0, text: 'Hi {{firstName | there}}' }],
  });
  await rpc('campaign_history_replies', {
    p_workspace: one.w,
    p_people: [1, 2].map((n) => ({
      id: `lead${n}`,
      campaign: old,
      name: `Old ${n}`,
      title: 'CEO',
      slug: `old-${n}`,
      at: `2026-12-0${n + 2}T00:00:00Z`,
    })),
  });

  await t.test('a member sees one list of results for both kinds of campaign', async () => {
    await as(one.u);
    const r = await rpc('campaign_results');
    const by = Object.fromEntries(r.campaigns.map((x: any) => [x.name, x]));
    assert.deepEqual(
      [by['Old one'].invites, by['Old one'].accepted, by['Old one'].replies, by['Old one'].todo],
      [20, 8, 2, 2],
    );
    assert.deepEqual([by['Own campaign'].contacts, by['Own campaign'].replies], [2, 1]);
    assert.equal(r.daily.filter((d: any) => d.c === old).length, 1, 'empty days are left out');
    assert.deepEqual([by['Old one'].hidden, by['Own campaign'].hidden], [true, false]);
    assert.deepEqual(
      visible(r).campaigns.map((x) => x.name),
      ['Own campaign'],
    );
    const p = await rpc('campaign_people', { p_campaign: c, p_search: 'fake1' });
    assert.deepEqual([p.total, p.rows[0].thread, p.steps.length], [1, 'CLASSIC_2-abc', 1]);
  });

  await t.test('the profile read before an invitation saves the people in common', async () => {
    const now = '2026-12-28T15:00:00Z'; // Monday, 10:00 New York.
    await q(`update campaign_engine.campaigns set status='running' where id=$1`, [c]);
    const read = async (slug: string, result: object) => {
      const contact = await v(
        `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id) values($1,$2,$3) returning id v`,
        [one.w, c, slug],
      );
      const token = randomUUID();
      const a = await v(
        `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,scheduled_for,status,claimed_at,claim_token,idempotency_key)
         values($1,$2,$3,$4,'lookup',$5,'claimed',$5,$6,$7) returning id v`,
        [one.w, c, contact, s, now, token, randomUUID()],
      );
      assert.equal(
        await v('select public.campaign_engine_complete($1,$2,$3,$4) v', [
          a,
          token,
          now,
          JSON.stringify({
            provider_id: `ACoA_${slug}`,
            network_distance: 'SECOND_DEGREE',
            ...result,
          }),
        ]),
        true,
      );
      return (
        await q(
          'select state,shared_connections n from campaign_engine.campaign_contacts where id=$1',
          [contact],
        )
      )[0];
    };
    assert.deepEqual(await read('read-1', { shared_connections: 12 }), {
      state: 'looked_up',
      n: 12,
    });
    assert.deepEqual(await read('read-2', { shared_connections: 0 }), { state: 'looked_up', n: 0 });
    // The number is a bonus: without it, or with the worker installed before, the invitation goes on.
    assert.deepEqual(await read('read-3', { shared_connections: null }), {
      state: 'looked_up',
      n: null,
    });
    assert.deepEqual(await read('read-4', {}), { state: 'looked_up', n: null });
    await q(`update campaign_engine.campaigns set status='draft' where id=$1`, [c]);
    await q(`delete from campaign_engine.campaign_actions where type='lookup'`);
    await q('delete from campaign_engine.provider_owners');
    await q(`delete from campaign_engine.campaign_contacts where linkedin_public_id like 'read-%'`);
  });

  await t.test(
    'people in common are kept per person and added up per invitation sent',
    async () => {
      const other = await v(
        `select id v from campaign_engine.campaign_contacts where linkedin_public_id='fake-2'`,
      );
      const invite = async (contact: string, shared: number | null, status: string) => {
        await q('update campaign_engine.campaign_contacts set shared_connections=$1 where id=$2', [
          shared,
          contact,
        ]);
        const a = await v(
          `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,status,idempotency_key)
         values($1,$2,$3,$4,'invite',(select id from campaign_engine.campaign_steps where campaign_id=$2 limit 1),now(),'done',$5) returning id v`,
          [one.w, c, contact, s, randomUUID()],
        );
        await q(
          `insert into campaign_engine.dispatch_intents(workspace_id,action_id,contact_id,sender_account_id,type,provider_id,body_sha256,counter_date,status,created_at,resolved_at)
         values($1,$2,$3,$4,'invite','ACoA_fake',repeat('0',64),'2026-12-26',$5,'2026-12-27T03:00:00Z','2026-12-27T03:00:00Z')`,
          [one.w, a, contact, s, status],
        );
      };
      await invite(ct, 12, 'sent');
      await invite(other, null, 'sent');
      const day = { c, d: '2026-12-26', k: 1, s: 12, w: 1 };
      assert.deepEqual((await rpc('campaign_results')).shared, [day], 'unknown is left out');
      await q('update campaign_engine.campaign_contacts set shared_connections=0 where id=$1', [
        other,
      ]);
      assert.deepEqual((await rpc('campaign_results')).shared, [{ ...day, k: 2 }], 'zero counts');
      const p = await rpc('campaign_people', { p_campaign: c, p_search: 'fake1' });
      assert.equal(p.rows[0].shared_connections, 12);
      await q('delete from campaign_engine.dispatch_intents');
      await q(`delete from campaign_engine.campaign_actions where type='invite'`);
    },
  );

  await t.test('the messages of both kinds of campaign can be read, and per person', async () => {
    assert.deepEqual((await rpc('campaign_messages', { p_campaign: old })).steps, [
      { type: 'message', hours: 0, text: 'Hi {{firstName | there}}' },
    ]);
    const m = await rpc('campaign_messages', { p_campaign: c });
    assert.deepEqual(m.steps, [{ type: 'message', hours: 0, text: 'Hello {{first_name|there}}' }]);
    const [mine] = await rpc('campaign_person_messages', { p_contact: ct });
    assert.deepEqual([mine.text, mine.sent_at], ['Hello Fake1', null]);
    // Own text wins; a text that cannot be filled in is shown as written.
    for (const [own, shown] of [
      ['Dear {{first_name}}', 'Dear Fake1'],
      ['Dear {{company}}', 'Dear {{company}}'],
    ]) {
      await q('update campaign_engine.campaign_contacts set step_overrides=$1 where id=$2', [
        JSON.stringify({ 0: own }),
        ct,
      ]);
      assert.equal((await rpc('campaign_person_messages', { p_contact: ct }))[0].text, shown);
    }
    assert.equal((await rpc('campaign_messages', { p_campaign: c })).personalised, 1);
  });

  await t.test("one person's text can change until it goes out", async () => {
    const edit = (text: string, position = 0) =>
      rpc('campaign_person_text', { p_contact: ct, p_position: position, p_text: text });
    const first = async () => (await rpc('campaign_person_messages', { p_contact: ct }))[0];
    const keep = (
      await q(
        'select state,current_step,step_overrides from campaign_engine.campaign_contacts where id=$1',
        [ct],
      )
    )[0];
    await q(
      "update campaign_engine.campaign_contacts set state='queued',current_step=-1 where id=$1",
      [ct],
    );
    assert.deepEqual([(await first()).position, (await first()).editable], [0, true]);
    await edit('  Bonne année Fake1 !\nhttps://youtu.be/x  ');
    assert.equal((await first()).text, 'Bonne année Fake1 !\nhttps://youtu.be/x');
    await assert.rejects(edit(' \n '), /Write a text/);
    await assert.rejects(edit('Hi {{first_name}}'), /real words/);
    await assert.rejects(edit('x', 9), /no longer/);
    for (const [state, step] of [
      ['messaging', 0],
      ['removed', -1],
      ['replied', -1],
    ]) {
      await q('update campaign_engine.campaign_contacts set state=$1,current_step=$2 where id=$3', [
        state,
        step,
        ct,
      ]);
      assert.equal((await first()).editable, false);
      await assert.rejects(edit('Too late'), /no longer/);
    }
    // The sender has started on it: LinkedIn may already have the old text.
    await q(
      "update campaign_engine.campaign_contacts set state='connected',current_step=-1 where id=$1",
      [ct],
    );
    assert.equal((await first()).editable, true);
    const [act] = await q(
      `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,status,idempotency_key)
       select ct.workspace_id,c.id,ct.id,c.sender_account_id,'message',s.id,now(),'claimed','edit-race' from campaign_engine.campaign_contacts ct
       join campaign_engine.campaigns c on c.id=ct.campaign_id join campaign_engine.campaign_steps s on s.campaign_id=c.id and s.position=0
       where ct.id=$1 returning id,workspace_id,sender_account_id`,
      [ct],
    );
    await q(
      `insert into campaign_engine.dispatch_intents(workspace_id,action_id,contact_id,sender_account_id,type,provider_id,body_sha256,counter_date)
       values($1,$2,$3,$4,'message','fake','x',current_date)`,
      [act.workspace_id, act.id, ct, act.sender_account_id],
    );
    await assert.rejects(edit('Too late'), /no longer/);
    await q('delete from campaign_engine.dispatch_intents where action_id=$1', [act.id]);
    await q('delete from campaign_engine.campaign_actions where id=$1', [act.id]);
    assert.match((await first()).text, /Bonne année/, 'a refused edit changes nothing');
    await q(
      'update campaign_engine.campaign_contacts set state=$1,current_step=$2,step_overrides=$3 where id=$4',
      [keep.state, keep.current_step, JSON.stringify(keep.step_overrides), ct],
    );
  });

  await t.test('everyone has one status: nothing, sent or replied', async () => {
    const people = (state = '') => rpc('campaign_people', { p_campaign: c, p_state: state });
    const all = await people();
    const { nothing, sent, replied } = all.counts;
    assert.equal(nothing + sent + replied, all.total);
    for (const s of ['nothing', 'sent', 'replied']) {
      const p = await people(s);
      assert.equal(p.total, all.counts[s]);
      assert.ok(p.rows.every((x: any) => x.status === s));
      assert.deepEqual(p.counts, all.counts, 'the counts stay those of the campaign');
    }
    const add = async (state: string, invited: boolean, messaged: boolean) => {
      const id = await v(
        `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,state,invite_sent_at,last_message_at)
         values($1,$2,$3,$4,case when $5 then now() end,case when $6 then now() end) returning id v`,
        [one.w, c, `status-${state}-${invited}`, state, invited, messaged],
      );
      const row = (await people()).rows.find((x: any) => x.id === id);
      await q('delete from campaign_engine.campaign_contacts where id=$1', [id]);
      return row.status;
    };
    assert.equal(await add('failed', false, false), 'nothing', 'refused before anything went out');
    assert.equal(await add('connected', false, false), 'nothing', 'already connected');
    assert.equal(await add('invite_sent', true, false), 'sent');
    assert.equal(await add('finished', false, true), 'sent');
    assert.equal(await add('replied', false, true), 'replied');
  });

  await t.test('follow-ups can be closed, and stay closed after a refresh', async () => {
    let f = await rpc('campaign_followups');
    assert.deepEqual(
      f.map((x: any) => [x.slug, x.done]),
      [
        ['fake-1', false],
        ['old-2', false],
        ['old-1', false],
      ],
    );
    assert.ok(f.every((x: any) => !('text' in x)));
    assert.equal(
      await rpc('campaign_followup_done', { p_source: 'botdog', p_ids: ['lead2'], p_done: true }),
      1,
    );
    assert.equal(
      await rpc('campaign_followup_done', { p_source: 'campaign', p_ids: [ct], p_done: true }),
      1,
    );
    f = await rpc('campaign_followups');
    assert.deepEqual(
      f.map((x: any) => x.done),
      [true, true, false],
    );
    // A newer reply opens it again.
    await q(
      `update campaign_engine.history_replies set replied_at=now()+interval '1 minute' where id='lead2'`,
    );
    assert.equal((await rpc('campaign_followups'))[0].done, false);
  });

  await t.test('personas count visible campaigns, and only invitations Campaign sent', async () => {
    await as(one.u);
    const before = await rpc('campaign_personas');
    const [row] = before.filter((x: any) => x.c === c);
    assert.equal(
      before.every((x: any) => x.c === c),
      true,
      'no earlier campaigns',
    );
    assert.equal(row.n, 2);
    assert.equal(row.r, 1);
    assert.equal(row.ex.name, 'Fake1 Person', 'the example is someone who replied');
    const accepted = async () => {
      const r = await rpc('campaign_results');
      return [
        r.campaigns.find((x: any) => x.id === c).accepted,
        r.daily.filter((x: any) => x.c === c).reduce((s: number, x: any) => s + x.a, 0),
      ];
    };
    const was = await accepted();
    // Accepted, but the invitation went out with another tool.
    const moved = await v(
      `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,title,state,invite_sent_at,connected_at)
       values($1,$2,'fake-moved','CEO','connected',now()-interval '2 days',now()) returning id v`,
      [one.w, c],
    );
    assert.deepEqual(await accepted(), was);
    await q(`update campaign_engine.campaigns set hidden=true where id=$1`, [c]);
    assert.deepEqual(await rpc('campaign_personas'), []);
    await q(`update campaign_engine.campaigns set hidden=false where id=$1`, [c]);
    await q(`delete from campaign_engine.campaign_contacts where id=$1`, [moved]);
  });

  await t.test('another workspace sees and changes nothing', async () => {
    await as(two.u);
    assert.deepEqual((await rpc('campaign_results')).campaigns, []);
    assert.deepEqual((await rpc('campaign_results')).shared, []);
    assert.deepEqual(await rpc('campaign_personas'), []);
    assert.deepEqual(await rpc('campaign_followups'), []);
    assert.equal(
      await rpc('campaign_followup_done', { p_source: 'botdog', p_ids: ['lead1'], p_done: true }),
      0,
    );
    await assert.rejects(rpc('campaign_people', { p_campaign: c }), /Unknown campaign/);
    for (const id of [c, old])
      await assert.rejects(rpc('campaign_messages', { p_campaign: id }), /Unknown campaign/);
    await assert.rejects(rpc('campaign_person_messages', { p_contact: ct }), /Unknown person/);
    await assert.rejects(
      rpc('campaign_person_text', { p_contact: ct, p_position: 0, p_text: 'x' }),
      /Unknown person/,
    );
    await as(randomUUID());
    for (const f of ['campaign_results', 'campaign_followups', 'campaign_personas'])
      await assert.rejects(rpc(f), /membership/);
    const may = (r: string, f: string) =>
      v('select has_function_privilege($1,$2,$3) v', [r, `public.${f}`, 'execute']);
    for (const f of [
      'campaign_history_sources()',
      'campaign_history_list(uuid,jsonb,int)',
      'campaign_history_save(uuid,uuid,jsonb,jsonb)',
      'campaign_history_replies(uuid,jsonb)',
      'campaign_history_steps(uuid,uuid,jsonb)',
      'campaign_history_chats_due(uuid,int)',
      'campaign_history_chats_save(uuid,jsonb)',
      'campaign_engine_reply(uuid,text,text,text,timestamptz)',
    ])
      for (const r of ['anon', 'authenticated']) assert.equal(await may(r, f), false, f);
    for (const f of [
      'campaign_personas()',
      'campaign_messages(uuid)',
      'campaign_person_messages(uuid)',
      'campaign_person_text(uuid,integer,text)',
    ])
      assert.deepEqual([await may('anon', f), await may('authenticated', f)], [false, true]);
    assert.equal(await may('anon', 'campaign_results()'), false);
    assert.equal(await may('authenticated', 'campaign_results()'), true);
  });
});
