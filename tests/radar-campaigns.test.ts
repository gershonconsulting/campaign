import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Radar campaigns on the engine', { timeout: 180_000 }, async (t) => {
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
  const states = async (c: string) =>
    Object.fromEntries(
      (
        await q(
          'select linkedin_public_id k,state from campaign_engine.campaign_contacts where campaign_id=$1',
          [c],
        )
      ).map((r: any) => [r.k, r.state]),
    );
  const set = (slug: string, sql: string) =>
    q(`update campaign_engine.campaign_contacts set ${sql} where linkedin_public_id=$1`, [slug]);
  const invite = { type: 'invite', invite_note: '' };
  let bridges = '',
    prospects = '';

  await t.test('an invitation-only campaign starts and ends at acceptance', async () => {
    bridges = await create('Bridges', [invite], { accept_timeout_days: 14 });
    await load(bridges, [{ linkedin_public_id: 'fake-a' }, { linkedin_public_id: 'fake-b' }]);
    await q('select public.campaign_engine_start($1,$2)', [bridges, NOW]);
    await plan();
    await q("update campaign_engine.campaign_actions set status='done'");
    await set('fake-a', "state='looked_up'");
    await set('fake-b', "state='connected',connected_at=now()");
    await plan();
    assert.equal(
      await v("select count(*)::int v from campaign_engine.campaign_actions where type='invite'"),
      1,
    );
    assert.equal((await states(bridges))['fake-b'], 'finished', 'already connected: nothing sent');
    await q("update campaign_engine.campaign_actions set status='done'");
    await set('fake-a', `state='connected',current_step=0,invite_sent_at='${NOW}'`);
    await plan();
    assert.equal((await states(bridges))['fake-a'], 'finished');
    assert.equal(
      await v("select count(*)::int v from campaign_engine.campaign_actions where type='message'"),
      0,
    );
  });

  await t.test('a sequence with neither invitation nor message is still refused', async () => {
    const c = await create('Visit only', [{ type: 'visit' }], {});
    await load(c, [{ linkedin_public_id: 'fake-v' }]);
    await assert.rejects(q('select public.campaign_engine_start($1)', [c]), /Invalid sequence/);
  });

  await t.test('a campaign scheduled for later does not hold back lookups today', async () => {
    const later = await create('Later', [{ type: 'message', body: 'Hi' }], {});
    await load(
      later,
      Array.from({ length: 31 }, (_, i) => ({ linkedin_public_id: `later-${i}` })),
    );
    const START = '2027-01-04T14:00:00Z';
    await q('select public.campaign_engine_start($1,$2)', [later, START]);
    await q(
      `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,scheduled_for,idempotency_key,created_at)
       select workspace_id,campaign_id,id,$2,'lookup','2027-01-04T14:00:00Z',id||':lookup:lookup','2026-12-24T20:00:00Z' from campaign_engine.campaign_contacts where campaign_id=$1`,
      [later, s],
    );
    assert.equal(await v('select campaign_engine.lookup_room($1,$2) v', [s, NOW]), true);
    assert.equal(await v('select campaign_engine.lookup_room($1,$2) v', [s, START]), false);
    await q('delete from campaign_engine.campaign_actions where campaign_id=$1', [later]);
    await q("update campaign_engine.campaigns set status='archived' where id=$1", [later]);
  });

  await t.test('a large list is looked up in small batches, best grade first', async () => {
    prospects = await create(
      'Prospects',
      [invite, { type: 'message', body: 'Hi {{first_name|there}}' }],
      { only_new_connections: true, radar_source: 'targets', radar_owner: 'me' },
    );
    await load(
      prospects,
      Array.from({ length: 400 }, (_, i) => ({
        linkedin_public_id: `fake-${i}`,
        radar_prospect_id: `L${i}`,
      })),
    );
    await q(
      "insert into public.targets(owner_key,lead_id,grade,botdog_pushed) values('me','L399','A',now()),('me','L398','D',now())",
    );
    await q('select public.campaign_engine_start($1,$2)', [prospects, NOW]);
    await q('select public.campaign_engine_radar_feed($1)', [NOW]);
    await plan();
    const looked = (await q(
      `select ct.linkedin_public_id k from campaign_engine.campaign_actions a join campaign_engine.campaign_contacts ct on ct.id=a.contact_id
       where a.campaign_id=$1 and a.type='lookup'`,
      [prospects],
    )) as { k: string }[];
    assert.equal(looked.length, 5, 'stock is the daily invitation limit');
    assert.ok(looked.some((x) => x.k === 'fake-399'));
    assert.ok(!looked.some((x) => x.k === 'fake-398'));
  });

  await t.test('lookups stop at the daily total and never starve a due message', async () => {
    for (let i = 0; i < 12; i++) {
      await q(
        "update campaign_engine.campaign_actions set status='done',created_at=$2 where campaign_id=$1",
        [prospects, NOW],
      );
      await q(
        `update campaign_engine.campaign_contacts set state='finished' where campaign_id=$1 and id in (select contact_id from campaign_engine.campaign_actions)`,
        [prospects],
      );
      await plan();
    }
    assert.ok(
      (await v(
        "select count(*)::int v from campaign_engine.campaign_actions where type='lookup'",
      )) <= 25,
    );
    await q(
      `update campaign_engine.campaign_contacts set state='connected',current_step=0,connected_at='${NOW}',invite_sent_at='${NOW}' where linkedin_public_id='fake-398'`,
    );
    await plan();
    assert.equal(
      await v("select count(*)::int v from campaign_engine.campaign_actions where type='message'"),
      1,
    );
  });

  await t.test('people connected before the campaign get no message', async () => {
    await q(
      "update campaign_engine.campaign_contacts set state='connected',connected_at=$2 where campaign_id=$1 and linkedin_public_id='fake-397'",
      [prospects, NOW],
    );
    await plan();
    assert.equal((await states(prospects))['fake-397'], 'finished');
  });

  await t.test('new Radar prospects join once; Botdog and 1st-degree people do not', async () => {
    const u = (x: string) => `https://www.linkedin.com/in/${x}/`;
    await q(
      `insert into public.targets(owner_key,lead_id,linkedin_url,first_name,grade,connection,botdog_pushed) values
      ('me','N1',$1,'New','A','2nd',null),('me','N2',$2,'Old','A','2nd',now()),('me','N3',$3,'Friend','A','1st',null),
      ('other','N4',$4,'Client','A','2nd',null),('me','N5',null,'NoUrl','A','2nd',null),('me','N6',$5,'InBridges','A','2nd',null)`,
      ['new-1', 'old-1', 'friend-1', 'client-1', 'fake-a'].map(u),
    );
    assert.equal(await v('select public.campaign_engine_radar_feed($1) v', [NOW]), 1);
    assert.equal(await v('select public.campaign_engine_radar_feed($1) v', [NOW]), 0);
    await set('new-1', "state='removed'");
    assert.equal(
      await v('select public.campaign_engine_radar_feed($1) v', [NOW]),
      0,
      'removed stays removed',
    );
    await set('new-1', "state='queued'");
    assert.equal((await states(prospects))['new-1'], 'queued');
    assert.equal(
      await v(
        "select campaign_engine.profile_slug('https://www.linkedin.com/in/Jos%C3%A9-fake?x=1') v",
      ),
      'josé-fake',
    );
    assert.equal(await v("select campaign_engine.profile_slug('https://x.com/in/bad%ZZ') v"), null);
  });

  await t.test('a Radar campaign stays running when its list is done', async () => {
    await q("update campaign_engine.campaign_contacts set state='finished'");
    await plan();
    const s2 = Object.fromEntries(
      (await q('select id,status from campaign_engine.campaigns')).map((r: any) => [
        r.id,
        r.status,
      ]),
    );
    assert.equal(s2[prospects], 'running');
    assert.equal(s2[bridges], 'completed');
  });
});
