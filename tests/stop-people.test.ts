import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { publicIds } from '../supabase/functions/_shared/launch.ts';

const url = (x: string) => `https://www.linkedin.com/in/${x}`;

test('people picked in the app become engine identities, all or none', () => {
  const data: any = {
    people: [
      { id: 'p1', linkedinUrl: url('jos%C3%A9-fake') },
      { id: 'p2', linkedinUrl: url('ann-fake') },
      { id: 'p3', linkedinUrl: '' },
    ],
  };
  assert.deepEqual(publicIds(data, ['p1', 'p2', 'p2']), ['josé-fake', 'ann-fake']);
  for (const bad of [[], undefined, 'p1', ['p1', 'unknown'], ['p3']])
    assert.throws(() => publicIds(data, bad));
});

test('stopping, blacklisting and answers to invitations', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const q = async (sql: string, args: unknown[] = []) => (await db.query(sql, args)).rows as any[];
  const v = async (sql: string, args: unknown[] = []) => (await q(sql, args))[0]?.v;
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create schema auth; create function auth.uid() returns uuid language sql as 'select null::uuid';
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
    create table public.targets(owner_key text,lead_id text,linkedin_url text,first_name text,last_name text,company text,title text,grade text,connection text,selected boolean default true,botdog_pushed timestamptz);
    create table public.config(owner_key text,key text,value text);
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
    '202612260005_campaign_reply_check_pace',
    '202612260012_campaign_first_message_check',
    '202612290001_campaign_stop_people',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  await q('update campaign_engine.engine_settings set pilot_mode=false,sending_enabled=true');
  const NOW = '2026-12-29T15:00:00Z';
  const space = async (name: string) => {
    const w = randomUUID();
    await q("insert into public.campaign_workspaces values($1,$2,'{}')", [w, name]);
    const s = await v(
      `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,daily_invite_limit,daily_message_limit,execution_mode)
       values($1,$2,'Fake','America/New_York',5,20,'live') returning id v`,
      [w, `acc_${name}`],
    );
    return { w, s };
  };
  const one = await space('one'),
    two = await space('two');
  const invite = { type: 'invite', invite_note: '' },
    message = { type: 'message', body: 'Hi {{first_name|there}}' };
  const create = async (
    x: { w: string; s: string },
    name: string,
    steps: unknown[],
    settings = {},
  ) => {
    const c = await v('select public.campaign_engine_create_campaign($1,$2,$3,$4,$5) v', [
      x.w,
      x.s,
      name,
      JSON.stringify(steps),
      JSON.stringify(settings),
    ]);
    await q('update campaign_engine.campaigns set app_campaign_id=$2 where id=$1', [c, name]);
    return c;
  };
  const load = (c: string, slugs: string[]) =>
    q('select public.campaign_engine_import_contacts($1,$2)', [
      c,
      JSON.stringify(slugs.map((s) => ({ linkedin_public_id: s, first_name: 'Fake' }))),
    ]);
  const state = (c: string, slug: string) =>
    v(
      'select state v from campaign_engine.campaign_contacts where campaign_id=$1 and linkedin_public_id=$2',
      [c, slug],
    );
  const stop = (w: string, app: string | null, slugs: string[]) =>
    v('select public.campaign_engine_stop_people($1,$2,$3,$4) v', [w, app, slugs, NOW]);

  const a = await create(one, 'app-a', [message]);
  const b = await create(one, 'app-b', [message]);
  const other = await create(two, 'app-a', [message]);
  await load(a, ['ann', 'bob', 'cat']);
  await load(b, ['ann2', 'bob2']);
  await load(other, ['ann', 'bob']);

  await t.test('stop: that campaign only, pending sends cancelled, others untouched', async () => {
    await q('select public.campaign_engine_start($1,$2)', [a, NOW]);
    await q(
      "update campaign_engine.campaign_contacts set state='connected',provider_id='P'||linkedin_public_id,connected_at=$2 where campaign_id=$1",
      [a, NOW],
    );
    await q('select public.campaign_engine_plan($1)', [NOW]);
    const open = () =>
      v(
        `select count(*)::int v from campaign_engine.campaign_actions x join campaign_engine.campaign_contacts ct on ct.id=x.contact_id
         where ct.linkedin_public_id='ann' and ct.campaign_id=$1 and x.type='message' and x.status in ('pending','claimed')`,
        [a],
      );
    assert.equal(await open(), 1, 'a message was about to go out');
    assert.equal(await stop(one.w, 'app-a', ['ANN', 'nobody']), 1);
    assert.equal(await open(), 0);
    assert.equal(await state(a, 'ann'), 'removed');
    assert.equal(await state(a, 'bob'), 'connected');
    assert.equal(await state(other, 'ann'), 'queued', 'another workspace is never touched');
    await q('select public.campaign_engine_plan($1)', [NOW]);
    assert.equal(await open(), 0, 'and it is not planned again');
    assert.equal(await stop(one.w, 'app-a', ['ann']), 0, 'twice is safe');
  });

  await t.test('blacklist: every campaign of the workspace', async () => {
    assert.equal(await stop(one.w, null, ['bob', 'bob2']), 2);
    assert.equal(await state(b, 'bob2'), 'removed');
    assert.equal(await state(other, 'bob'), 'queued');
  });

  await t.test('someone who already answered keeps that state', async () => {
    await q(
      "update campaign_engine.campaign_contacts set state='replied' where campaign_id=$1 and linkedin_public_id='cat'",
      [a],
    );
    assert.equal(await stop(one.w, null, ['cat']), 0);
    assert.equal(await state(a, 'cat'), 'replied');
  });

  await t.test('the Radar feed leaves out blacklisted and unticked people', async () => {
    const r = await create(two, 'radar', [invite, message], {
      radar_source: 'targets',
      radar_owner: 'me',
    });
    await load(r, ['seed']);
    await q('select public.campaign_engine_start($1,$2)', [r, NOW]);
    await q(`update public.campaign_workspaces set data=$2 where id=$1`, [
      two.w,
      JSON.stringify({
        blacklist: [
          { kind: 'profile', value: url('black-1') },
          { kind: 'company', value: 'Rival' },
          { kind: 'title', value: 'recruiter' },
          { kind: 'company', value: '' },
        ],
      }),
    ]);
    const add = (id: string, company: string, title: string, selected: boolean | null) =>
      q(
        "insert into public.targets(owner_key,lead_id,linkedin_url,first_name,company,title,grade,connection,selected) values('me',$1,$2,'F',$3,$4,'A','2nd',$5)",
        [id, url(id) + '/', company, title, selected],
      );
    await add('good-1', 'Good Co', 'CEO', true);
    await add('black-1', 'Good Co', 'CEO', true);
    await add('rival-1', 'The RIVAL Group', 'CEO', true);
    await add('title-1', 'Good Co', 'Senior Recruiter', true);
    await add('unticked-1', 'Good Co', 'CEO', false);
    await add('unknown-1', 'Good Co', 'CEO', null);
    assert.equal(await v('select public.campaign_engine_radar_feed($1) v', [NOW]), 1);
    assert.equal(await state(r, 'good-1'), 'queued');
    const paused = () =>
      v("select paused v from campaign_engine.campaign_contacts where linkedin_public_id='good-1'");
    await q("update public.targets set selected=false where lead_id='good-1'");
    await q('select public.campaign_engine_radar_feed($1)', [NOW]);
    assert.equal(await paused(), true, 'unticked after joining: held');
    await q("update public.targets set selected=true where lead_id='good-1'");
    await q('select public.campaign_engine_radar_feed($1)', [NOW]);
    assert.equal(await paused(), false, 'ticked again: released');
    await q(
      "update campaign_engine.campaign_contacts set paused=true where linkedin_public_id='good-1'",
    );
    await q('select public.campaign_engine_radar_feed($1)', [NOW]);
    assert.equal(await paused(), true, 'someone else paused this person: never released');
  });

  await t.test(
    'people who accepted and were never messaged are watched for an answer',
    async () => {
      const i = await create(one, 'invites', [invite]);
      await load(i, ['yes', 'old', 'chat', 'noid']);
      await q('select public.campaign_engine_start($1,$2)', [i, NOW]);
      await q(
        `update campaign_engine.campaign_contacts set state='finished',provider_id='P-'||linkedin_public_id,
      invite_sent_at=now()-interval '3 days',connected_at=now()-interval '2 days' where campaign_id=$1`,
        [i],
      );
      await q(
        "update campaign_engine.campaign_contacts set connected_at=now()-interval '60 days' where linkedin_public_id='old'",
      );
      await q(
        "update campaign_engine.campaign_contacts set chat_id='c9',last_message_at=now() where linkedin_public_id='chat'",
      );
      await q(
        "update campaign_engine.campaign_contacts set provider_id=null where linkedin_public_id='noid'",
      );
      await q('update campaign_engine.sender_accounts set checked_at=now() where id=$1', [two.s]);
      await q(
        "update campaign_engine.sender_accounts set checked_at=now()-interval '1 hour' where id=$1",
        [one.s],
      );
      const w = await v('select public.campaign_engine_watch() v');
      assert.ok(w.connected.some((c: any) => c.provider_id === 'P-yes' && c.since && !c.chat_id));
      for (const no of ['P-old', 'P-chat', null])
        assert.ok(!w.connected.some((c: any) => c.provider_id === no), String(no));
      const yes = w.connected.find((c: any) => c.provider_id === 'P-yes').id;
      assert.equal(
        await v("select public.campaign_engine_reply($1,'chat-yes','m-yes',null,now()) v", [yes]),
        true,
      );
      assert.equal(await state(i, 'yes'), 'replied');
      assert.equal(
        await v(
          "select chat_id v from campaign_engine.campaign_contacts where linkedin_public_id='yes'",
        ),
        'chat-yes',
      );
    },
  );

  await t.test('only the server can stop people', async () => {
    for (const r of ['anon', 'authenticated'])
      assert.equal(
        await v(
          `select has_function_privilege('${r}','public.campaign_engine_stop_people(uuid,text,text[],timestamptz)','execute') v`,
        ),
        false,
      );
    assert.equal(
      await v(
        "select has_function_privilege('service_role','public.campaign_engine_stop_people(uuid,text,text[],timestamptz)','execute') v",
      ),
      true,
    );
  });
});
