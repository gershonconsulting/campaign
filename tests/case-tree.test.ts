import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

/** The sending rules run for real here, in an in-memory database. LinkedIn is replaced by `degree`. */
test('One tree: Connected and Not connected', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  t.after(() => db.close());
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows as any[];
  const v = async (s: string, p: unknown[] = []) => (await q(s, p))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select '00000000-0000-0000-0000-000000000001'::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create table public.campaign_list_sources(id uuid,workspace_id uuid,campaign_id text,kind text,label text,config jsonb,created_by uuid,created_at timestamptz);
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
    create table public.targets(owner_key text,lead_id text,linkedin_url text,first_name text,last_name text,company text,title text,grade text,connection text,selected boolean default true,botdog_pushed timestamptz);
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
    '202612260020_campaign_messages',
    '202612270010_campaign_people_in_common',
    '202612270020_campaign_signals',
    '202612270030_campaign_message_lane',
    '202612270040_campaign_lane_start',
    '202612280001_campaign_invite_hold',
    '202612290001_campaign_stop_people',
    '202701010001_campaign_case_tree',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  await q('update campaign_engine.engine_settings set pilot_mode=false,sending_enabled=true');

  const invite = { type: 'invite', invite_note: '' };
  const msg = (body: string, delay_days = 0, side?: string) => ({
    type: 'message',
    body,
    delay_days,
    side,
  });
  /** A workspace of its own per scenario: nothing leaks between them. */
  const world = async (limits = { invites: 20, messages: 40 }) => {
    const w = randomUUID(),
      degree: Record<string, 'FIRST_DEGREE' | 'SECOND_DEGREE'> = {},
      sent: { who: string; type: string; text: string; day: string }[] = [];
    let now = new Date('2026-12-28T14:00:00Z'); // Monday, 9:00 in New York
    await q('delete from public.campaign_members');
    await q('update campaign_engine.campaigns set status=$1 where status=$2', [
      'archived',
      'running',
    ]);
    await q('update campaign_engine.api_limiter set requests=default');
    await q("insert into public.campaign_workspaces values($1,'Fake Co','{}')", [w]);
    await q(
      "insert into public.campaign_members values('00000000-0000-0000-0000-000000000001',$1)",
      [w],
    );
    const s = await v(
      `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,daily_invite_limit,daily_message_limit,execution_mode)
       values($1,$2,'Fake','America/New_York',$3,$4,'live') returning id v`,
      [w, `acc_${w.replaceAll('-', '')}`, limits.invites, limits.messages],
    );
    const at = () => now.toISOString();
    const contact = async (slug: string) =>
      (
        await q(
          'select * from campaign_engine.campaign_contacts where workspace_id=$1 and linkedin_public_id=$2',
          [w, slug],
        )
      )[0];
    return {
      w,
      sent,
      at,
      contact,
      async campaign(
        name: string,
        steps: unknown[],
        people: Record<string, 1 | 2>,
        settings = {},
        overrides = {},
      ) {
        const c = await v('select public.campaign_engine_create_campaign($1,$2,$3,$4,$5) v', [
          w,
          s,
          name,
          JSON.stringify(steps),
          JSON.stringify({ accept_timeout_days: 14, ...settings }),
        ]);
        for (const [k, d] of Object.entries(people))
          degree[k] = d === 1 ? 'FIRST_DEGREE' : 'SECOND_DEGREE';
        await q('select public.campaign_engine_import_contacts($1,$2)', [
          c,
          JSON.stringify(
            Object.keys(people).map((k) => ({
              linkedin_public_id: k,
              first_name: k,
              step_overrides: overrides,
            })),
          ),
        ]);
        await q('select public.campaign_engine_start($1,$2)', [c, at()]);
        return c as string;
      },
      async accept(slug: string) {
        const c = await contact(slug);
        await q("select public.campaign_engine_event($1,'accepted',$2,'{}',$3)", [
          c.id,
          `acc-${w}-${slug}`,
          at(),
        ]);
      },
      /** Plans and carries out everything due for some days, ten minutes at a time. */
      async run(days: number) {
        for (let d = 0; d < days; d++) {
          const morning = new Date(now);
          for (let i = 0; i < 52; i++) {
            const count = sent.length;
            await q('select public.campaign_engine_plan($1)', [at()]);
            let worked = false;
            for (let j = 0; j < 8; j++) {
              const a = await v('select public.campaign_engine_claim($1,true) v', [at()]);
              if (!a) break;
              worked = true;
              if (a.type === 'lookup' || a.type === 'visit') {
                await q('select public.campaign_engine_complete($1,$2,$3,$4)', [
                  a.id,
                  a.claim_token,
                  at(),
                  JSON.stringify({
                    provider_id: `P-${a.public_id}`,
                    network_distance: degree[a.public_id] || 'SECOND_DEGREE',
                  }),
                ]);
                continue;
              }
              const b = await v('select public.campaign_engine_dispatch_begin($1,$2,$3) v', [
                a.id,
                a.claim_token,
                at(),
              ]);
              assert.ok(b.intent, JSON.stringify(b));
              sent.push({
                who: a.public_id,
                type: a.type,
                text: b.text,
                day: at().slice(0, 10),
              });
              await q('select public.campaign_engine_dispatch_confirm($1,$2,$3)', [
                b.intent,
                JSON.stringify(
                  a.type === 'invite' ? { invite_id: a.id } : { chat_id: `C-${a.public_id}` },
                ),
                at(),
              ]);
            }
            now = new Date(now.getTime() + 600_000);
            const left = await v(
              "select count(*)::int v from campaign_engine.campaign_actions where workspace_id=$1 and status='pending' and scheduled_for<$2::timestamptz+interval '9 hours'",
              [w, morning.toISOString()],
            );
            if (!worked && sent.length === count && !left) break;
          }
          now = new Date(morning.getTime() + 86_400_000);
        }
      },
      got: (slug: string) => sent.filter((x) => x.who === slug).map((x) => x.text || x.type),
    };
  };

  await t.test('a new campaign sends each person down their own side', async () => {
    const x = await world();
    await x.campaign(
      'Tree',
      [
        { ...invite, side: 'new' },
        msg('thanks for connecting {{first_name|there}}', 0, 'new'),
        msg('new, again', 2, 'new'),
        msg('we already know each other {{first_name|there}}', 0, 'connected'),
        msg('known, again', 5, 'connected'),
      ],
      { ann: 1, bob: 2, cat: 2 },
    );
    await x.run(1);
    assert.deepEqual(x.got('ann'), ['we already know each other ann']);
    assert.deepEqual(x.got('bob'), ['invite'], 'an invitation, then nothing until it is accepted');
    await x.accept('bob');
    await x.run(9);
    assert.deepEqual(x.got('ann'), ['we already know each other ann', 'known, again']);
    assert.deepEqual(x.got('bob'), ['invite', 'thanks for connecting bob', 'new, again']);
    assert.deepEqual(x.got('cat'), ['invite']);
    await x.run(10);
    assert.equal((await x.contact('cat')).state, 'invite_expired', 'not accepted: it stops');
    assert.deepEqual(x.got('cat'), ['invite']);
    assert.equal((await x.contact('ann')).side, 'connected');
    assert.equal((await x.contact('bob')).side, 'new');
  });

  await t.test('a reply stops either side', async () => {
    const x = await world();
    await x.campaign(
      'Tree',
      [
        { ...invite, side: 'new' },
        msg('hello new', 0, 'new'),
        msg('hello known', 0, 'connected'),
        msg('again', 2, 'connected'),
      ],
      { ann: 1 },
    );
    await x.run(1);
    await q("select public.campaign_engine_event($1,'replied','r1','{}',$2)", [
      (await x.contact('ann')).id,
      x.at(),
    ]);
    await x.run(5);
    assert.deepEqual(x.got('ann'), ['hello known']);
  });

  await t.test('running invitations: people already started keep their sequence', async () => {
    const x = await world({ invites: 2, messages: 40 });
    const c = await x.campaign(
      'Radar',
      [invite, msg('thanks for connecting'), msg('following up', 1)],
      { bob: 2, cat: 2, ann: 1, eve: 2 },
      { only_new_connections: true },
    );
    await q(
      "update campaign_engine.campaign_contacts set priority=case when linkedin_public_id in ('bob','cat') then 1 else 3 end where campaign_id=$1",
      [c],
    );
    await q(
      "update campaign_engine.campaign_contacts set paused=true where linkedin_public_id in ('ann','eve')",
    );
    await x.run(1);
    assert.deepEqual(x.got('bob'), ['invite']);
    const r = await v("select public.campaign_engine_add_side($1,'new',$2,$3) v", [
      c,
      JSON.stringify([msg('we already know each other'), msg('known, again', 5)]),
      x.at(),
    ]);
    assert.deepEqual(r, { kept: 2, queued: 2, added: 2 });
    await q("update campaign_engine.campaign_contacts set paused=false where state='queued'");
    await x.accept('bob');
    await x.run(11);
    assert.deepEqual(x.got('bob'), ['invite', 'thanks for connecting', 'following up']);
    assert.deepEqual(x.got('ann'), ['we already know each other', 'known, again']);
    assert.deepEqual(x.got('eve'), ['invite']);
  });

  await t.test('running messages: the Not connected side is added, own texts kept', async () => {
    const x = await world();
    const c = await x.campaign(
      'Connections',
      [msg('general'), msg('second', 5)],
      { ann: 1, bob: 2 },
      {},
      { '0': 'written for you' },
    );
    const steps = [
      invite,
      msg('thanks for connecting, {{first_name|there}}'),
      msg('second for new', 5),
    ];
    await q("select public.campaign_engine_add_side($1,'connected',$2,$3)", [
      c,
      JSON.stringify(steps),
      x.at(),
    ]);
    await assert.rejects(
      q("select public.campaign_engine_add_side($1,'connected',$2)", [c, JSON.stringify(steps)]),
      /already has both sides/,
    );
    await x.run(1);
    await x.accept('bob');
    await x.run(11);
    assert.deepEqual(x.got('ann'), ['written for you', 'second']);
    assert.deepEqual(x.got('bob'), ['invite', 'thanks for connecting, bob', 'second for new']);
    // Started campaigns stay locked for everything else.
    await assert.rejects(
      q("update campaign_engine.campaign_steps set body='x' where campaign_id=$1", [c]),
      /locked/,
    );
    const shown = await v('select public.campaign_messages($1) v', [c]);
    assert.deepEqual(
      shown.steps.map((s: any) => s.side),
      ['connected', 'connected', 'new', 'new', 'new'],
    );
    const bob = await v('select public.campaign_person_messages($1) v', [
      (await x.contact('bob')).id,
    ]);
    assert.deepEqual(
      bob.map((s: any) => [s.type, !!s.sent_at]),
      [
        ['invite', true],
        ['message', true],
        ['message', true],
      ],
    );
  });

  await t.test('messages keep their share of lookups next to a long invitation list', async () => {
    const x = await world({ invites: 5, messages: 20 });
    const many = (p: string, d: 1 | 2) =>
      Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`${p}${i}`, d]));
    await x.campaign('Invitations', [invite, msg('hi')], many('inv', 2));
    const c = await x.campaign('Connections', [msg('general')], many('msg', 1));
    await q("select public.campaign_engine_add_side($1,'connected',$2)", [
      c,
      JSON.stringify([invite, msg('new')]),
    ]);
    await x.run(1);
    const count = (type: string) => x.sent.filter((s) => s.type === type).length;
    assert.equal(count('invite'), 5);
    // Invitations may look up 5 spare people a day out of the shared total of 25.
    assert.ok(count('message') >= 15, `${count('message')} messages`);
  });

  await t.test('a campaign without a tree never invites anyone', async () => {
    const x = await world();
    await x.campaign('New Year', [msg('Happy New Year')], { ann: 1, bob: 2 });
    await x.run(5);
    assert.deepEqual(x.got('ann'), ['Happy New Year']);
    assert.deepEqual(x.got('bob'), []);
    assert.equal(
      (await x.contact('bob')).last_error,
      'Connection required; sequence has no invitation',
    );
  });

  await t.test(
    'Radar adds people already connected only when there is a message for them',
    async () => {
      const x = await world();
      const settings = { radar_source: 'targets', radar_owner: 'me' };
      const c = await x.campaign('Radar', [invite, msg('hi')], { zed: 2 }, settings);
      await q(
        "insert into public.targets(owner_key,lead_id,linkedin_url,connection,botdog_pushed) values('me','1','https://www.linkedin.com/in/known','1st',null),('me','2','https://www.linkedin.com/in/old-known','1st',now()),('me','3','https://www.linkedin.com/in/fresh','2nd',null)",
      );
      assert.equal(await v('select public.campaign_engine_radar_feed($1) v', [x.at()]), 1);
      assert.equal(await x.contact('known'), undefined);
      await q("select public.campaign_engine_add_side($1,'new',$2)", [
        c,
        JSON.stringify([msg('we know each other')]),
      ]);
      assert.equal(await v('select public.campaign_engine_radar_feed($1) v', [x.at()]), 1);
      assert.ok(await x.contact('known'));
      assert.equal(await x.contact('old-known'), undefined);
    },
  );

  await t.test('sides that cannot work are refused', async () => {
    const x = await world();
    const only = await x.campaign('M', [msg('hi')], { ann: 1 });
    const inv = await x.campaign('I', [invite, msg('hi')], { bob: 2 });
    const add = (c: string, main: string | null, steps: unknown) =>
      q('select public.campaign_engine_add_side($1,$2,$3)', [c, main, JSON.stringify(steps)]);
    await assert.rejects(add(only, null, [invite]), /Unknown side/);
    await assert.rejects(add(only, 'connected', [msg('no invitation first')]), /invitation/);
    await assert.rejects(add(only, 'connected', [invite, invite]), /only messages/);
    await assert.rejects(add(only, 'connected', []), /needs steps/);
    await assert.rejects(add(inv, 'connected', [invite]), /start with an invitation/);
    await assert.rejects(add(inv, 'new', [invite]), /only messages/);
    await assert.rejects(add(inv, 'new', [msg(' ')]), /blank/);
    const draft = async (steps: unknown[]) => x.campaign('D', steps, { [`p${Math.random()}`]: 2 });
    await assert.rejects(draft([{ ...invite, side: 'connected' }]), /invite_side/);
    await assert.rejects(
      draft([msg('a', 0, 'new'), { ...invite, side: 'new' }]),
      /Invalid sequence/,
    );
    await draft([msg('a', 0, 'connected'), { ...invite, side: 'new' }, msg('b', 0, 'new')]);
  });
});
