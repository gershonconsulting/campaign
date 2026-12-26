import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { inviteText, inviteToken, type Teammate } from '../src/team.ts';

const token = 'a1'.repeat(32);

test('an invitation link carries only a well-formed code', () => {
  assert.equal(inviteToken(`?invite=${token}`), token);
  assert.equal(inviteToken('?invite=short'), '');
  assert.equal(inviteToken(`?invite=${token}<script>`), '');
  assert.equal(inviteToken(''), '');
  const text = inviteText(
    { name: 'Fake Helper', role: 'followup', token } as Teammate,
    'Client One',
    'https://campaign.gershon.ai',
  );
  assert.match(text, /^Hi Fake,/);
  assert.match(text, /help with the follow-ups of Client One/);
  assert.ok(text.includes(`https://campaign.gershon.ai/?invite=${token}`));
});

test('team access in the database', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const v = async (text: string, params: unknown[] = []) => (await q(text, params))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; grant usage on schema auth to authenticated;
    create table auth.users(id uuid primary key);
    create table auth.identities(user_id uuid, provider text, identity_data jsonb);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.config(owner_key text,key text,value text);
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);`);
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
    '202612260004_campaign_read_first',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  await db.exec(
    `insert into auth.users select ('00000000-0000-4000-8000-00000000000'||n)::uuid from generate_series(1,8) n`,
  );
  for (const n of [2, 3, 4, 5, 6])
    await q('insert into auth.identities values($1,$2,$3)', [
      id(n),
      'linkedin_oidc',
      JSON.stringify({ email: `Person${n}@example.com`, email_verified: n !== 5, name: `P${n}` }),
    ]);
  const ws = await v(`select public.campaign_engine_create_workspace('Client One') v`);
  const other = await v(`select public.campaign_engine_create_workspace('Client Two') v`);
  await q(
    `insert into public.campaign_members(user_id,workspace_id,role) values($1,$2,'owner'),($3,$4,'owner')`,
    [id(1), ws, id(8), other],
  );

  /** Runs one call as a signed-in browser user. */
  const as = async (n: number, sql: string, params: unknown[] = []) => {
    await db.exec(`set test.uid='${id(n)}'; set role authenticated`);
    try {
      return await v(sql, params);
    } finally {
      await db.exec('reset role');
    }
  };
  const invite = (n: number, slug: string, role = 'followup', email = '') =>
    as(n, 'select public.campaign_team_invite($1,$2,$3,$4) v', [
      'Fake Helper',
      `https://www.linkedin.com/in/${slug}/`,
      email,
      role,
    ]);
  const list = (n = 1) => as(n, 'select public.campaign_team_list() v');
  const join = (n: number, tk: string | null = null) =>
    as(n, 'select public.campaign_team_join($1) v', [tk]);
  const me = (n: number) => as(n, 'select public.campaign_me() v');

  // Two people who replied, in two workspaces.
  const contact: Record<string, string> = {};
  for (const [w, account, slug] of [
    [ws, 'acc_one', 'fake-one'],
    [other, 'acc_two', 'fake-two'],
  ]) {
    const s = await v('select public.campaign_engine_attach_sender($1,$2,$3) v', [w, account, 'S']);
    const c = await v('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
      w,
      s,
      'C',
      JSON.stringify([{ type: 'message', body: 'Hello' }]),
    ]);
    await q('select public.campaign_engine_import_contacts($1,$2)', [
      c,
      JSON.stringify([
        { linkedin_public_id: slug, first_name: 'F' },
        { linkedin_public_id: `${slug}-silent` },
      ]),
    ]);
    contact[slug] = await v(
      `update campaign_engine.campaign_contacts set state='finished',chat_id='chat-'||linkedin_public_id,last_message_at=now()-interval '1 day' where linkedin_public_id=$1 returning id v`,
      [slug],
    );
    contact[`${slug}-silent`] = await v(
      `update campaign_engine.campaign_contacts set chat_id='private' where linkedin_public_id=$1 returning id v`,
      [`${slug}-silent`],
    );
    await q('select public.campaign_engine_reply(p_contact=>$1,p_chat=>$2,p_message=>$3)', [
      contact[slug],
      `chat-${slug}`,
      `m-${slug}`,
    ]);
  }
  const target = (n: number, slug: string) =>
    v(`select public.campaign_conversation_target($1,'campaign',$2) v`, [id(n), contact[slug]]);

  let helper = '';
  await t.test('only checked details are accepted, once per person', async () => {
    await assert.rejects(invite(1, 'x y'), /LinkedIn profile link/);
    await assert.rejects(invite(1, 'fake-helper', 'owner'), /access level/);
    await assert.rejects(invite(1, 'fake-helper', 'followup', 'nope'), /email/);
    helper = await invite(1, 'Fake-Helper');
    await assert.rejects(invite(1, 'fake-helper'), /already has access/);
  });
  await t.test('strangers cannot join or manage', async () => {
    assert.equal(await join(3), false);
    assert.equal(await join(3, 'f'.repeat(64)), false);
    assert.equal(await join(7, (await list())[0].token), false, 'no LinkedIn sign-in');
    await assert.rejects(list(3), /owner or a Full member/);
    await assert.rejects(invite(3, 'someone'), /owner or a Full member/);
  });
  await t.test('the owner opening the link does not use it up', async () => {
    const [m] = await list();
    assert.equal(await join(1, m.token), true);
    assert.equal((await list())[0].joined_at, null);
  });
  await t.test('the link works for one LinkedIn account', async () => {
    const [m] = await list();
    assert.equal(await join(2, m.token), true);
    assert.equal(await join(3, m.token), false);
    assert.deepEqual(await me(2), { workspace: 'Client One', role: 'followup' });
    const [after] = await list();
    assert.equal(after.token, null);
    assert.equal(after.joined_as, 'P2, Person2@example.com');
  });
  await t.test('a helper works the follow-ups of that workspace and nothing else', async () => {
    const people = await as(2, 'select public.campaign_followups() v');
    assert.deepEqual(
      people.map((p: any) => p.slug),
      ['fake-one'],
    );
    const done = (ids: string[]) =>
      as(2, `select public.campaign_followup_done('campaign',$1,true) v`, [ids]);
    assert.equal(await done([contact['fake-one']]), 1);
    assert.equal(await done([contact['fake-two']]), 0, 'other workspace');
    for (const call of [
      'public.campaign_snapshot()',
      `public.campaign_save('{}',0)`,
      'public.campaign_results()',
      'public.campaign_engine_live()',
      'public.campaign_engine_inbox()',
      'public.campaign_engine_activity()',
      `public.campaign_people('${id(9)}')`,
      'public.campaign_team_list()',
      `public.campaign_team_role('${helper}','full')`,
      `public.campaign_team_remove('${helper}')`,
    ])
      await assert.rejects(as(2, `select ${call} v`), /membership|access|owner/i, call);
    assert.equal(await as(2, 'select count(*)::int v from public.campaign_workspaces'), 0);
    await assert.rejects(as(2, 'select 1 v from public.campaign_team'), /permission denied/);
  });
  await t.test('a conversation can be read only for someone who replied', async () => {
    assert.equal((await target(2, 'fake-one')).chat, 'chat-fake-one');
    assert.equal((await target(1, 'fake-one')).account, 'acc_one');
    assert.equal(await target(2, 'fake-one-silent'), null);
    assert.equal(await target(2, 'fake-two'), null);
    await assert.rejects(target(3, 'fake-one'), /no longer have access/);
    await assert.rejects(
      as(2, `select public.campaign_conversation_target('${id(1)}','campaign','x') v`),
      /permission denied/,
    );
  });
  await t.test('access level changes and removal apply at once', async () => {
    await as(1, `select public.campaign_team_role($1,'full') v`, [helper]);
    assert.equal((await me(2)).role, 'admin');
    assert.equal((await list(2)).length, 1);
    await assert.rejects(as(2, 'select public.campaign_team_remove($1) v', [helper]), /your own/);
    await as(1, `select public.campaign_team_role($1,'followup') v`, [helper]);
    assert.equal((await me(2)).role, 'followup');
    await assert.rejects(
      as(8, `select public.campaign_team_role($1,'full') v`, [helper]),
      /no longer in the team/,
    );
    await as(8, 'select public.campaign_team_remove($1) v', [helper]);
    assert.equal((await list()).length, 1, 'another workspace cannot remove');
    await as(1, 'select public.campaign_team_remove($1) v', [helper]);
    assert.equal(await me(2), null);
    await assert.rejects(as(2, 'select public.campaign_followups() v'), /no longer have access/);
    assert.equal((await me(1)).role, 'owner');
  });
  await t.test('a verified LinkedIn email is enough without the link', async () => {
    await invite(1, 'four', 'full', 'PERSON4@example.com');
    await invite(1, 'five', 'followup', 'person5@example.com');
    assert.equal(await join(4), true);
    assert.equal((await me(4)).role, 'admin');
    assert.equal(await join(5), false, 'email not verified by LinkedIn');
  });
  await t.test(
    'background checks leave calls free for a person who opens a conversation',
    async () => {
      const background = () => v('select public.campaign_engine_reserve_provider() v');
      const reading = () => v('select public.campaign_read_reserve_provider() v');
      await q(`update campaign_engine.api_limiter set requests='{}'`);
      for (let i = 0; i < 5; i++) assert.equal(await background(), 0);
      assert.ok((await background()) > 0, 'the sixth background call waits');
      for (let i = 0; i < 3; i++) assert.equal(await reading(), 0);
      assert.ok((await reading()) > 0, 'never more than eight in all');
      // Six used, the two oldest about to expire: background may go when four are left.
      await q(`update campaign_engine.api_limiter set requests=array(
      select clock_timestamp()-make_interval(secs=>s) from unnest(array[50,40,30,20,10,5]) s)`);
      const wait = await background();
      assert.ok(wait > 15 && wait <= 20, String(wait));
      for (const fn of ['campaign_engine_reserve_provider', 'campaign_read_reserve_provider'])
        for (const role of ['anon', 'authenticated'])
          assert.equal(
            await v(`select has_function_privilege($1,$2,'execute') v`, [role, `public.${fn}()`]),
            false,
          );
    },
  );
});
