import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import { metrics, newStep, type Campaign, type Data } from '../src/model.ts';
import { withEngine } from '../src/live.ts';
import { confirmedKnowledge } from './fixtures/knowledge.ts';

const sender = {
  id: 's1',
  clientId: 'main',
  name: 'Fake Sender',
  initials: 'FS',
  status: 'Connected' as const,
  accountType: 'LinkedIn',
  timezone: 'Europe/Paris',
  limits: { invite: 5, message: 20, visit: 30 },
  providerId: 'acc_fakeone',
};
const step = (type: any, over = {}) => ({ ...newStep(type), ...over });
const draft = (over: Partial<Campaign> = {}): Campaign => ({
  id: 'app1',
  name: 'Fake campaign',
  clientId: 'main',
  senderId: 's1',
  status: 'Draft',
  priority: false,
  createdAt: '2026-12-24T00:00:00Z',
  startAt: '',
  endAt: '',
  dailyCap: 20,
  timezone: 'Europe/Paris',
  workStart: 0,
  workEnd: 24,
  workDays: [0, 1, 2, 3, 4, 5, 6],
  autoFeed: false,
  steps: [
    step('visit'),
    step('invite', { body: 'Hello {{firstName|there}}' }),
    step('acceptance', { hours: 336 }),
    step('wait', { hours: 24 }),
    step('message', { body: 'Thanks {{firstName}}, {{company|your company}}?' }),
    step('wait', { hours: 72 }),
    step('message', { body: 'Following up' }),
    step('end'),
  ],
  ...over,
});
const person = (n: number, over = {}) => ({
  id: `p${n}`,
  firstName: `Fake${n}`,
  lastName: 'Person',
  title: 'CEO',
  company: '',
  linkedinUrl: `https://www.linkedin.com/in/fake-${n}`,
  country: '',
  city: '',
  grade: '',
  score: 0,
  owner: '',
  language: '',
  connected: false,
  source: 'CSV',
  ...over,
});
const data = (c = draft(), people = [person(1), person(2)]): Data => ({
  clients: [{ id: 'main', name: 'Fake Co', key: 'F' }],
  campaigns: [c],
  people,
  enrollments: people.map((p) => ({
    id: `e-${p.id}`,
    campaignId: c.id,
    personId: p.id,
    state: 'queued',
    step: 0,
    nextAt: '',
    skipReason: '',
  })),
  senders: [sender],
  conversations: [],
  activities: [],
  blacklist: [],
  snippets: [],
  templates: [],
  settings: { timezone: 'Europe/Paris', digest: false, notifications: true, killSwitch: false },
  knowledge: { main: confirmedKnowledge() },
});

test('a draft compiles to exactly the texts and waits shown in the app', () => {
  const c = compileCampaign(data(), 'app1');
  assert.deepEqual(
    c.steps.map((s: any) => [s.type, s.delay_days]),
    [
      ['visit', 0],
      ['invite', 0],
      ['message', 1],
      ['message', 3],
    ],
  );
  assert.deepEqual(c.contacts[0].step_overrides, {
    1: 'Hello Fake1',
    2: 'Thanks Fake1, your company?',
    3: 'Following up',
  });
  assert.equal(c.settings.accept_timeout_days, 14);
  assert.deepEqual(c.schedule.days, [7, 1, 2, 3, 4, 5, 6]);
  assert.equal(c.schedule.invites, 5, 'the LinkedIn account limit wins over the campaign cap');
});

test('anything the engine cannot do faithfully is refused', () => {
  const bad = (steps: any[]) => () => compileCampaign(data(draft({ steps })), 'app1');
  const msg = step('message', { body: 'Hi' });
  assert.throws(bad([step('react'), msg, step('end')]), /cannot be sent live/);
  assert.throws(bad([step('message', { body: 'Hi', variants: ['Yo'] }), step('end')]), /variants/);
  assert.throws(bad([step('invite'), step('acceptance'), step('end')]), /at least one message/);
  assert.throws(() => compileCampaign(data(draft({ status: 'Running' })), 'app1'), /draft/);
  assert.throws(
    () => compileCampaign(data(draft(), [person(1, { firstName: '' })]), 'app1'),
    /no value/,
  );
});

test('blacklisted prospects never reach the engine', () => {
  const d = data(draft(), [person(1), person(2, { company: 'Blocked Ltd' })]);
  d.blacklist = [{ id: 'b', clientId: '', kind: 'company', value: 'blocked' }];
  assert.equal(compileCampaign(d, 'app1').contacts.length, 1);
});

test('client workspaces on the engine', { timeout: 180_000 }, async (t) => {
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
    '202612260005_campaign_reply_check_pace',
    '202612260012_campaign_first_message_check',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  await q('update campaign_engine.engine_settings set pilot_mode=false,sending_enabled=true');

  const workspace = (name: string) =>
    v('select public.campaign_engine_create_workspace($1,$2) v', [name, 'Europe/Paris']);
  const one = await workspace('Client One'),
    two = await workspace('Client Two');
  const attach = (w: string, acc: string) =>
    v('select public.campaign_engine_attach_sender($1,$2,$3) v', [w, acc, 'Fake Sender']);
  const s1 = await attach(one, 'acc_fakeone');
  await attach(two, 'acc_faketwo');
  const snap = async (w: string): Promise<Data> =>
    v('select data v from public.campaign_workspaces where id=$1', [w]);
  const claim = () => v('select public.campaign_engine_claim(now(),true) v');

  await t.test('creating twice is safe and an account has one workspace', async () => {
    assert.equal(await workspace('client one'), one);
    assert.equal(await attach(one, 'acc_fakeone'), s1);
    assert.equal((await snap(one)).senders.length, 1);
    await assert.rejects(attach(two, 'acc_fakeone'), /another workspace/);
  });

  const put = async (w: string, id: string) => {
    const d = await snap(w);
    d.settings.killSwitch = false;
    const c = draft({
      id,
      senderId: d.senders[0].id,
      steps: [
        step('message', { body: 'Hi {{firstName}}' }),
        step('wait', { hours: 24 }),
        step('message', { body: 'Again' }),
        step('end'),
      ],
    });
    const filled = { ...data(c, [person(1), person(2)]), senders: d.senders, settings: d.settings };
    await q('update public.campaign_workspaces set data=$2 where id=$1', [
      w,
      JSON.stringify(filled),
    ]);
    return compileCampaign(filled, id);
  };
  const launch = (w: string, id: string, c: any) =>
    v('select public.campaign_engine_launch($1,$2,$3,$4,$5,$6,$7,$8) v', [
      w,
      id,
      c.account,
      c.name,
      ...[c.steps, c.contacts, c.settings, c.schedule].map((x) => JSON.stringify(x)),
    ]);

  await t.test('start is all or nothing and marks the draft running', async () => {
    const c = await put(one, 'a1');
    await assert.rejects(launch(one, 'a1', { ...c, account: 'acc_faketwo' }), /Connect a LinkedIn/);
    assert.equal(await v('select count(*)::int v from campaign_engine.campaigns'), 0);
    assert.equal((await launch(one, 'a1', c)).added, 2);
    const d = await snap(one);
    assert.equal(d.campaigns[0].status, 'Running');
    assert.ok(d.campaigns[0].startedAt);
    await assert.rejects(launch(one, 'a1', c), /draft/);
  });

  await t.test('"Stop all sending" holds that workspace only', async () => {
    await launch(two, 'b1', await put(two, 'b1'));
    await q('select public.campaign_engine_plan(now())');
    const stop = (w: string, on: boolean) =>
      q(
        `update public.campaign_workspaces set data=jsonb_set(data,'{settings,killSwitch}',to_jsonb($2::boolean)) where id=$1`,
        [w, on],
      );
    await stop(one, true);
    const a = await claim();
    assert.equal(a.account, 'acc_faketwo');
    assert.equal(await claim(), null);
    await stop(one, false);
    assert.equal((await claim()).account, 'acc_fakeone');
  });

  await t.test('pause reaches the engine', async () => {
    const set = (s: string) =>
      q('select public.campaign_engine_set_campaign($1,$2,$3)', [one, 'a1', s]);
    const status = () =>
      v(`select status v from campaign_engine.campaigns where app_campaign_id='a1'`);
    await set('paused');
    assert.equal(await status(), 'paused');
    assert.equal((await snap(one)).campaigns[0].status, 'Paused');
    await set('running');
    assert.equal(await status(), 'running');
    await assert.rejects(
      q('select public.campaign_engine_set_campaign($1,$2,$3)', [two, 'a1', 'paused']),
      /not been started/,
    );
  });

  await t.test(
    'a first message carries the invitation time; a reply keeps its thread',
    async () => {
      const def = await v(
        `select pg_get_functiondef('public.campaign_engine_dispatch_begin(uuid,uuid,timestamptz)'::regprocedure) v`,
      );
      assert.match(def, /'since',ct\.last_message_at,'invited',ct\.invite_sent_at\)/);
      const ct = await v(
        `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,state)
       select workspace_id,id,'fake-early','connected' from campaign_engine.campaigns where workspace_id=$1 limit 1 returning id v`,
        [one],
      );
      await q(`select public.campaign_engine_reply($1,'chat-early','m-early',null,now())`, [ct]);
      const [row] = await q(
        'select state,chat_id from campaign_engine.campaign_contacts where id=$1',
        [ct],
      );
      assert.deepEqual(row, { state: 'replied', chat_id: 'chat-early' });
      await q('delete from campaign_engine.inbox_messages where contact_id=$1', [ct]);
      await q('delete from campaign_engine.campaign_events where contact_id=$1', [ct]);
      await q('delete from campaign_engine.campaign_contacts where id=$1', [ct]);
    },
  );

  await t.test('a reply stops the sequence and only its workspace can read it', async () => {
    const [ct] = await q(
      `update campaign_engine.campaign_contacts set state='messaging',chat_id='chat1',last_message_at=now()-interval '1 day',provider_id='P1'
      where id=(select ct.id from campaign_engine.campaign_contacts ct where workspace_id=$1 order by linkedin_public_id limit 1) returning id`,
      [one],
    );
    await q('update campaign_engine.sender_accounts set checked_at=now() where workspace_id=$1', [
      two,
    ]);
    const w = await v('select public.campaign_engine_watch() v');
    assert.equal(w.account, 'acc_fakeone');
    assert.deepEqual(
      w.messaged.map((m: any) => m.id),
      [ct.id],
    );
    const again = async (minutes: number) => {
      await q(
        `update campaign_engine.sender_accounts set checked_at=now()-make_interval(mins=>$2) where workspace_id=$1`,
        [one, minutes],
      );
      return v('select public.campaign_engine_watch() v');
    };
    assert.equal(await again(29), null, 'the provider allows 100 reads a day');
    assert.equal((await again(31)).account, 'acc_fakeone');
    const reply = () =>
      v(`select public.campaign_engine_reply($1,'chat1','m1','Interested',now()) v`, [ct.id]);
    assert.equal(await reply(), true);
    assert.equal(await reply(), false);
    assert.equal(
      await v('select state v from campaign_engine.campaign_contacts where id=$1', [ct.id]),
      'replied',
    );
    assert.equal(
      await v(
        `select count(*)::int v from campaign_engine.campaign_actions where contact_id=$1 and status in ('pending','claimed')`,
        [ct.id],
      ),
      0,
    );
    const u1 = randomUUID(),
      u2 = randomUUID();
    await q(
      'insert into public.campaign_members values($1,$2),($3,$4)'
        .replace(/\$2\)/, "$2,'owner')")
        .replace(/\$4\)/, "$4,'owner')"),
      [u1, one, u2, two],
    );
    const inbox = async (u: string) => {
      await q(`select set_config('test.uid',$1,false)`, [u]);
      return v('select public.campaign_engine_inbox() v');
    };
    assert.equal((await inbox(u1))[0].text, 'Interested');
    assert.deepEqual(await inbox(u2), []);
    assert.equal((await v('select public.campaign_me() v')).workspace, 'Client Two');
    await assert.rejects(inbox(randomUUID()), /membership/);
  });

  await t.test(
    'losing LinkedIn stops the sender; a manual pause survives reconnection',
    async () => {
      const health = (h: string) => q('select public.campaign_engine_health($1,$2)', [s1, h]);
      const status = () =>
        v('select status v from campaign_engine.sender_accounts where id=$1', [s1]);
      await health('errored');
      assert.equal(await status(), 'disconnected');
      await health('connected');
      assert.equal(await status(), 'active');
      await q(
        `update campaign_engine.sender_accounts set status='paused',paused_reason='provider_refusals' where id=$1`,
        [s1],
      );
      await attach(one, 'acc_fakeone');
      await health('connected');
      assert.equal(await status(), 'paused');
    },
  );

  await t.test('browsers cannot call the service functions', async () => {
    for (const f of [
      'campaign_engine_attach_sender(uuid,text,text,text,int,int)',
      'campaign_engine_launch(uuid,text,text,text,jsonb,jsonb,jsonb,jsonb)',
      'campaign_engine_create_workspace(text,text)',
      'campaign_engine_set_campaign(uuid,text,text)',
      'campaign_engine_watch(timestamptz)',
      'campaign_engine_reply(uuid,text,text,text,timestamptz)',
    ])
      for (const r of ['anon', 'authenticated'])
        assert.equal(
          await v('select has_function_privilege($1,$2,$3) v', [r, `public.${f}`, 'execute']),
          false,
          f,
        );
  });
});
