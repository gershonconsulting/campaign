import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { campaignLine, linkedInOf, persons, totals, type AdminAccount } from '../src/admin.ts';

const user = (name: string, email: string, role: string, seen: string | null) =>
  ({ name, email, role, last_seen_at: seen, last_sign_in_at: seen, signed_in: !!seen }) as any;

test('two owner logins of one person are one user; anyone else stays separate', () => {
  const list = persons([
    user('Fake Owner', 'a@example.com', 'owner', '2026-12-24T10:00:00Z'),
    user('fake ówner', 'b@example.com', 'owner', '2026-12-28T10:00:00Z'),
    user('Fake Owner', 'c@example.com', 'admin', '2026-12-29T10:00:00Z'),
    user('Fake Owner', 'd@example.com', 'admin', null),
  ]);
  assert.deepEqual(
    list.map((p) => p.emails),
    [['a@example.com', 'b@example.com'], ['c@example.com'], ['d@example.com']],
  );
  assert.equal(list[0].last_seen_at, '2026-12-28T10:00:00Z');
});

test('LinkedIn is shown for its own person only', () => {
  const a = { linkedin: [{ name: 'Fake One', health: 'connected', status: 'active' }] } as any;
  const p = (name: string) => persons([user(name, 'x@example.com', 'admin', null)])[0];
  assert.equal(linkedInOf(p('Fake One'), a).label, 'Connected');
  assert.equal(linkedInOf(p('Fake Two'), a).label, 'Not connected');
  a.linkedin[0].health = 'disconnected';
  assert.equal(linkedInOf(p('Fake One'), a).label, 'To reconnect');
  assert.equal(
    campaignLine({ total: 4, running: 1, scheduled: 0, draft: 2, paused: 1, completed: 0 }),
    '2 drafts · 1 paused',
  );
});

test('the Admin page in the database', { timeout: 180_000 }, async () => {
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

  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  for (const n of [1, 2, 3, 4, 5])
    await q(`insert into auth.users values($1,$2,'2026-12-24T10:00:00Z',$3)`, [
      id(n),
      `p${n}@example.com`,
      JSON.stringify({ name: n < 3 ? 'Fake Owner' : `Person ${n}` }),
    ]);
  await q(`insert into auth.sessions values($1,'2026-12-30 08:00')`, [id(2)]);
  const ours = await v(`select public.campaign_engine_create_workspace('Gershon Consulting') v`);
  const client = await v(`select public.campaign_engine_create_workspace('Client One') v`);
  // Two owner logins, one full member, and the owner of a client account.
  for (const [n, ws, role] of [
    [1, ours, 'owner'],
    [2, ours, 'owner'],
    [3, ours, 'admin'],
    [4, client, 'owner'],
  ] as const)
    await q('insert into public.campaign_members(user_id,workspace_id,role) values($1,$2,$3)', [
      id(n),
      ws,
      role,
    ]);
  await q(
    `insert into public.campaign_team(workspace_id,name,linkedin_url,email,role,user_id)
      values($1,'Waiting Person','https://www.linkedin.com/in/w','w@example.com','full',null),
            ($1,'Helper','https://www.linkedin.com/in/h','h@example.com','followup',$2)`,
    [client, id(5)],
  );
  await q(
    `insert into public.campaign_login_access(linkedin_email,workspace_id,role) values('v@example.com',$1,'viewer')`,
    [client],
  );
  const as = async (who: number | 'anon', text: string) => {
    await db.exec(
      who === 'anon'
        ? `set test.uid=''; set role anon`
        : `set test.uid='${id(who)}'; set role authenticated`,
    );
    try {
      return await v(text);
    } finally {
      await db.exec('reset role');
    }
  };
  const read = 'select public.campaign_admin_accounts() v',
    ask = 'select public.campaign_is_admin() v';

  // Before anyone is listed, nobody gets in: an owner role alone is not enough.
  assert.equal(await as(1, ask), false);
  await assert.rejects(as(1, read), /administrator only/);
  await db.exec(await sql('ops/install-admin.sql'));
  await db.exec(await sql('ops/install-admin.sql'));
  for (const n of [1, 2]) assert.equal(await as(n, ask), true);
  // Full member of the same account, owner of a client account, follow-up helper: all refused.
  for (const n of [3, 4, 5]) {
    assert.equal(await as(n, ask), false);
    await assert.rejects(as(n, read), /administrator only/);
  }
  await assert.rejects(as('anon', read), /permission denied/);
  await assert.rejects(as('anon', ask), /permission denied/);
  await assert.rejects(
    as(3, `insert into campaign_engine.platform_admins(user_id) values('${id(3)}') returning 1 v`),
    /permission denied/,
  );

  // One running campaign with results, one later, one hidden with results, and drafts.
  const s = await v('select public.campaign_engine_attach_sender($1,$2,$3) v', [
    ours,
    'acc_fake',
    'Fake Owner',
  ]);
  const campaign = async (name: string, set: string) => {
    const c = await v('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
      ours,
      s,
      name,
      JSON.stringify([{ type: 'message', body: 'Hello' }]),
    ]);
    await q('select public.campaign_engine_import_contacts($1,$2)', [
      c,
      JSON.stringify([{ linkedin_public_id: `${name}-a` }, { linkedin_public_id: `${name}-b` }]),
    ]);
    await q(`update campaign_engine.campaigns set ${set} where id=$1`, [c]);
    return c;
  };
  const live = await campaign(
    'live',
    `status='running',started_at=now()-interval '1 day',app_campaign_id='app-live'`,
  );
  await campaign('later', `status='running',started_at=now()+interval '3 days'`);
  const hidden = await campaign('hidden', `status='paused',hidden=true`);
  const sent = async (contact: string, type: string) => {
    const action = await v(
      `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,status,idempotency_key)
        select workspace_id,campaign_id,id,$2,$3,(select id from campaign_engine.campaign_steps where campaign_id=ct.campaign_id limit 1),now(),'done',$4
        from campaign_engine.campaign_contacts ct where id=$1 returning id v`,
      [contact, s, type, randomUUID()],
    );
    await q(
      `insert into campaign_engine.dispatch_intents(workspace_id,action_id,contact_id,sender_account_id,type,provider_id,body_sha256,counter_date,status,created_at,resolved_at)
        values($1,$2,$3,$4,$5,'ACoA_fake',repeat('0',64),'2026-12-26','sent',now(),now())`,
      [ours, action, contact, s, type],
    );
  };
  for (const c of [live, hidden]) {
    const contact = await v(
      `update campaign_engine.campaign_contacts set invite_sent_at=now()-interval '2 hours',connected_at=now()-interval '1 hour',
        chat_id='chat-'||linkedin_public_id,state='finished',last_message_at=now()-interval '1 minute'
        where campaign_id=$1 and linkedin_public_id like '%-a' returning id v`,
      [c],
    );
    for (const type of ['invite', 'message']) await sent(contact, type);
    await q('select public.campaign_engine_reply(p_contact=>$1,p_chat=>$2,p_message=>$3)', [
      contact,
      await v('select chat_id v from campaign_engine.campaign_contacts where id=$1', [contact]),
      `m-${contact}`,
    ]);
  }
  await q(`update public.campaign_workspaces set data=data||$2::jsonb where id=$1`, [
    ours,
    JSON.stringify({
      campaigns: [
        { id: 'app-live', status: 'Running' },
        { id: 'd1', status: 'Draft' },
        { id: 'old', status: 'Archived' },
      ],
      enrollments: [
        { campaignId: 'd1', state: 'queued' },
        { campaignId: 'd1', state: 'skipped' },
        { campaignId: 'app-live', state: 'queued' },
      ],
    }),
  ]);

  const info = await as(1, read);
  const a = (name: string): AdminAccount => info.accounts.find((x: any) => x.name === name);
  const g = a('Gershon Consulting');
  assert.deepEqual(g.campaigns, {
    total: 3,
    running: 1,
    scheduled: 1,
    draft: 1,
    paused: 0,
    completed: 0,
  });
  assert.deepEqual(
    [g.contacts, g.invites, g.accepted, g.messages, g.replies],
    [5, 1, 1, 1, 1],
    'the hidden campaign and its results are left out',
  );
  assert.ok(g.last_at);
  const me = persons(g.users).find((p) => p.role === 'owner')!;
  assert.equal(me.emails.length, 2);
  assert.match(me.last_seen_at!, /^2026-12-30T08:00/);
  const c = a('Client One');
  assert.equal(c.campaigns.total, 0);
  assert.deepEqual(
    c.users.map((u) => [u.name, u.role, u.signed_in]),
    [
      ['Helper', 'followup', true],
      ['Person 4', 'owner', true],
      ['Waiting Person', 'admin', false],
      [null, 'viewer', false],
    ],
  );
  const t = totals(info.accounts);
  assert.deepEqual([t.accounts, t.people, t.signedIn, t.campaigns], [2, 6, 4, 3]);
  // The personal invitation codes never leave the database.
  const token = await v(`select token v from public.campaign_team where name='Waiting Person'`);
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(info).includes(token));
  assert.ok(!JSON.stringify(info).includes('token'));
});
