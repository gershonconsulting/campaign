import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { hasLevel, REASON_LABEL } from '../src/results.ts';
import {
  botdogReply,
  interestOf,
  rateConversation,
  rateNext,
} from '../supabase/functions/_shared/rating.ts';
import { UnipileError } from '../supabase/functions/_shared/unipile-v2.ts';

const REASONS = Object.keys(REASON_LABEL);

test('the last message in Botdog counts only when it is theirs', () => {
  const lead = {
    hasUnreadReply: true,
    lastMessage: 'Yes',
    repliedAt: '2026-12-20T10:00:00Z',
    events: [
      { type: 'LINKEDIN_MESSAGE_SENT', createdAt: '2026-12-19T10:00:00Z' },
      // The rest of the sequence is cancelled after a reply.
      { type: 'LINKEDIN_MESSAGE_SKIPPED', createdAt: '2026-12-21T10:00:00Z' },
    ],
  };
  const sent = { type: 'LINKEDIN_MESSAGE_SENT', createdAt: '2026-12-21T10:00:00Z' };
  assert.equal(botdogReply(lead), 'Yes');
  assert.equal(botdogReply({ ...lead, hasUnreadReply: false }), null);
  assert.equal(botdogReply({ ...lead, events: [...lead.events, sent] }), null);
  assert.equal(botdogReply({ ...lead, repliedAt: null }), null);
  assert.equal(botdogReply({ ...lead, lastMessage: null }), null);
  assert.equal(botdogReply({}), null);
});

test('interest follows the rules of Pulse', () => {
  // All texts are made up.
  const cases: [string, string | null, string][] = [
    ['No thank you', 'Low', 'declined'],
    ['Merci, mais nous avons déjà un partenaire', 'Low', 'declined'],
    ['Not now, maybe next quarter', 'Low', 'later'],
    ['We offer SEO services for companies like yours', 'Low', 'selling'],
    ['Happy birthday Olivier!', 'Low', 'greeting'],
    ['I am out of office until Monday', 'Low', 'away'],
    ['Avec plaisir, on peut se parler mardi', 'High', 'interested'],
    ['Oui', 'High', 'interested'],
    // A refusal next to a real ask is not a refusal.
    ['No thanks for the deck, but can we talk Tuesday? Call me', 'High', 'interested'],
    ['On vacation this week, let’s talk in January', 'High', 'interested'],
    // "call" inside "basically" and "oui" inside "Louis" are not interest.
    ['Basically we are in Saint-Louis', 'Medium', 'replied'],
    ['Thanks for the message', 'Medium', 'replied'],
    ['', 'Medium', 'replied'],
    // Kinds of answers Pulse's keywords alone left at Medium.
    ["Sorry, I can't help you there", 'Low', 'declined'],
    ['It is too early for the US, stay in touch', 'Low', 'later'],
    ['Merci, j’y penserai', 'Low', 'later'],
    ['Could you share the deck and how much they raise?', 'High', 'interested'],
    ['I would be interested', 'High', 'interested'],
    ['We are not interested', 'Low', 'declined'],
    ['Pas intéressé', 'Low', 'declined'],
  ];
  for (const [text, interest, reason] of cases)
    assert.deepEqual(interestOf(text), { interest, reason }, text);
});

test('the last thing they wrote decides, not our own words', () => {
  const line = (mine: boolean, text: string) => ({ mine, text, at: '', files: 0 });
  assert.equal(
    rateConversation([line(false, 'Yes, interested'), line(false, 'No thanks'), line(true, 'Oui')])
      .interest,
    'Low',
  );
  assert.deepEqual(rateConversation([line(true, 'Hello')]), {
    interest: null,
    reason: 'unreadable',
  });
});

test('filters', () => {
  assert.ok(hasLevel(null, '') && hasLevel(null, 'none') && hasLevel('High', 'High'));
  assert.ok(!hasLevel('Low', 'High') && !hasLevel('Low', 'none'));
});

test('ratings in the database', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const v = async (text: string, params: unknown[] = []) => (await q(text, params))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create table auth.identities(user_id uuid,provider text,identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create table public.campaign_audit(workspace_id uuid,actor_id uuid,event text);
    create table public.config(owner_key text,key text,value text);
    create table public.targets(owner_key text,linkedin_url text,grade text,collected_date timestamptz);
    create table public.icp_rules(owner_key text primary key,role_regex text,senior_regex text,bad_regex text);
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
    '202612250010_campaign_team',
    '202612250020_campaign_reply_ratings',
    '202612250030_campaign_botdog_chats',
    '202612250040_campaign_conversation_links',
    '202612260006_campaign_rating_rules',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  const rpc = async (name: string, args: Record<string, unknown> = {}) => {
    const keys = Object.keys(args);
    return v(
      `select public.${name}(${keys.map((k, i) => `${k}=>$${i + 1}`).join(',')}) v`,
      keys.map((k) => args[k]),
    );
  };
  const as = (u: string) => q(`select set_config('test.uid',$1,false)`, [u]);
  const make = async (name: string, owner: string | null) => {
    const w = await rpc('campaign_engine_create_workspace', { p_name: name }),
      u = randomUUID();
    await q('insert into auth.users values($1)', [u]);
    await q(
      'insert into public.campaign_members(user_id,workspace_id,radar_owner) values($1,$2,$3)',
      [u, w, owner],
    );
    return { w, u };
  };
  const one = await make('Client One', 'own1'),
    two = await make('Client Two', null);
  await q(`insert into public.icp_rules values('own1','(founder|ceo)',null,'(investor)')`);
  await q(`insert into public.targets values
    ('own1','https://www.linkedin.com/in/Old-1/','A',now()),('own1','https://www.linkedin.com/in/old-2','D',now()),
    ('own2','https://www.linkedin.com/in/old-3','A',now()),('own1','https://www.linkedin.com/in/old-4','?',now())`);
  await rpc('campaign_engine_attach_sender', {
    p_workspace: one.w,
    p_account: 'acc_fake',
    p_name: 'Fake Sender',
  });
  await q(`update campaign_engine.sender_accounts set execution_mode='live',status='active'`);
  const camp = randomUUID();
  await q(
    `insert into campaign_engine.history_campaigns(workspace_id,id,name,status,created_at) values($1,$2,'Old','completed',now())`,
    [one.w, camp],
  );
  const person = (n: number, title: string, days: number) =>
    q(
      `insert into campaign_engine.history_replies(workspace_id,id,campaign_id,name,title,linkedin_public_id,replied_at)
        values($1,$2,$3,$4,$5,$6,now()-make_interval(days=>$7))`,
      [one.w, `lead${n}`, camp, `Old ${n}`, title, `old-${n}`, days],
    );
  await person(1, 'Baker', 1);
  await person(2, 'CEO', 2);
  await person(3, 'Founder', 3);
  await person(4, '', 4);
  await person(5, 'CEO and investor', 90);
  const list = async () =>
    Object.fromEntries((await rpc('campaign_followups')).map((x: any) => [x.id, x]));

  await t.test('fit: Radar grade first, then the job title, else nothing', async () => {
    await as(one.u);
    const f = await list();
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((n) => f[`lead${n}`].fit),
      ['High', 'Low', 'Medium', null, 'Low'],
    );
    assert.deepEqual(
      [1, 3, 4].map((n) => f[`lead${n}`].fit_from),
      ['radar', 'title', null],
    );
    assert.equal(f.lead1.interest, null);
  });

  const said: Record<string, string> = {
    'old-1': 'private words, could you send me details',
    'old-2': 'private words, no thank you',
    'old-4': 'private words, not interested',
  };
  const read = async (x: any, found?: (chat: string) => PromiseLike<unknown>) => {
    if (x.slug === 'old-3') throw new UnipileError(404, 'gone', 'gone');
    if (!x.chat) await found?.(`chat-${x.slug}`);
    return {
      chat: `chat-${x.slug}`,
      messages: [{ mine: false, at: '', files: 0, text: said[x.slug] }],
    };
  };
  // Botdog knows nothing useful about these people.
  const get = async (): Promise<any> => ({ hasUnreadReply: false });
  await t.test('recent replies are rated once, and no words are kept', async () => {
    for (const rated of [1, 1, 0, 1, 0])
      assert.deepEqual(await rateNext(rpc, { read, get }), { rated }, 'newest first, then nobody');
    const f = await list();
    assert.deepEqual(
      [1, 2, 3, 4, 5].map((n) => f[`lead${n}`].interest),
      ['High', 'Low', null, 'Low', null],
    );
    assert.equal(f.lead4.fit, null, 'what they answered never changes Fit');
    assert.equal(
      await v(`select chat_id v from campaign_engine.history_replies where id='lead1'`),
      'chat-old-1',
    );
    // The screen gets the saved thread, for a link to the exact conversation.
    assert.equal(f.lead1.thread, 'chat-old-1');
    assert.equal(f.lead3.thread, null);
    await q(`update campaign_engine.history_replies set botdog_chat='bot3' where id='lead3'`);
    assert.equal((await list()).lead3.botdog, 'bot3');
    const dump = JSON.stringify([
      await q('select * from campaign_engine.reply_ratings'),
      await q('select * from campaign_engine.history_replies'),
      f,
    ]);
    assert.ok(!dump.includes('private words'));
    await assert.rejects(
      q(`update campaign_engine.reply_ratings set reason='private words'`),
      /check constraint/,
    );
    for (const r of await q(
      'select distinct reason r from campaign_engine.reply_ratings where reason is not null',
    ))
      assert.ok(REASONS.includes(r.r));
  });

  await t.test('a full rate window keeps the turn for the next run', async () => {
    await q(
      `update campaign_engine.reply_ratings set checked_at=now()-interval '2 days',rated_at=now()-interval '2 days' where reply_id='lead1'`,
    );
    await q(`update campaign_engine.history_replies set chat_id=null where id='lead1'`);
    const busy = async (_: unknown, found?: (chat: string) => PromiseLike<unknown>) => {
      await found?.('chat-old-1');
      throw new UnipileError(429, 'api/too_many_requests', 'full');
    };
    assert.deepEqual(await rateNext(rpc, { read: busy, get }), { rated: 0 });
    assert.equal(
      await v(`select chat_id v from campaign_engine.history_replies where id='lead1'`),
      'chat-old-1',
      'the thread found before the refusal is kept',
    );
    assert.equal((await list()).lead1.interest, 'High', 'the earlier rating stays');
    assert.deepEqual(await rateNext(rpc, { read, get }), { rated: 1 });
  });

  await t.test(
    'a newer answer is read in Botdog, several in one run, without LinkedIn',
    async () => {
      await q(`update campaign_engine.reply_ratings set checked_at=now()-interval '2 days',
      rated_at=now()-interval '9 days' where reply_id in ('lead1','lead2')`);
      const at = '2026-12-20T10:00:00.000Z';
      const lead = { hasUnreadReply: true, repliedAt: at };
      const asked: string[] = [];
      const fromBotdog = async (path: string) => {
        asked.push(path);
        return path === 'leads/lead1'
          ? { ...lead, lastMessage: 'private words, no thank you' }
          : {};
      };
      const never = async () => assert.fail('LinkedIn must not be asked');
      await q(
        `insert into public.config(owner_key,key,value) values('own1','botdog_api_key','fake')`,
      );
      assert.deepEqual(
        await rateNext(rpc, { linkedin: false, most: 60, read: never as any, get: fromBotdog }),
        { rated: 1 },
      );
      assert.deepEqual([...new Set(asked)], ['leads/lead1', 'leads/lead2']);
      const f = await list();
      assert.deepEqual([f.lead1.interest, f.lead1.fit], ['Low', 'High']);
      assert.equal(f.lead2.interest, 'Low', 'the earlier rating stays');
    },
  );

  await t.test('a rating by hand wins until it is cleared', async () => {
    const set = (value: string | null) =>
      rpc('campaign_reply_rate', {
        p_source: 'botdog',
        p_id: 'lead2',
        p_kind: 'interest',
        p_value: value,
      });
    await set('High');
    await rpc('campaign_rating_save', {
      p_workspace: one.w,
      p_source: 'botdog',
      p_id: 'lead2',
      p_interest: 'Low',
      p_reason: 'declined',
    });
    assert.deepEqual(
      [(await list()).lead2.interest, (await list()).lead2.interest_by_hand],
      ['High', true],
    );
    await set(null);
    assert.equal((await list()).lead2.interest, 'Low');
    await assert.rejects(set('Great'), /check constraint/);
  });

  await t.test('others cannot rate; a helper sees ratings but does not change them', async () => {
    const args = { p_source: 'botdog', p_id: 'lead1', p_kind: 'fit', p_value: 'Low' };
    await as(two.u);
    await assert.rejects(rpc('campaign_reply_rate', args), /Unknown person/);
    const helper = randomUUID();
    await q('insert into auth.users values($1)', [helper]);
    await q(
      `insert into public.campaign_team(workspace_id,name,linkedin_url,role,user_id) values($1,'Helper','x','followup',$2)`,
      [one.w, helper],
    );
    await as(helper);
    const f = await list();
    assert.deepEqual([f.lead1.fit, f.lead1.interest, f.lead1.can_rate], ['High', 'Low', false]);
    await assert.rejects(rpc('campaign_reply_rate', args), /membership/);
    const may = (r: string, x: string) =>
      v('select has_function_privilege($1,$2,$3) v', [r, `public.${x}`, 'execute']);
    for (const x of [
      'campaign_rating_next(timestamptz)',
      'campaign_rating_save(uuid,text,text,text,text)',
      'campaign_rating_release(uuid,text,text)',
    ])
      for (const r of ['anon', 'authenticated']) assert.equal(await may(r, x), false, x);
    assert.equal(await may('anon', 'campaign_reply_rate(text,text,text,text)'), false);
    assert.equal(await may('authenticated', 'campaign_followups()'), true);
  });
});
