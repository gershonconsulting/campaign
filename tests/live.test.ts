import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  campaignNote,
  connectStep,
  engineLine,
  percent,
  settled,
  totals,
  workingDays,
  type EngineLive,
  type LiveCampaign,
} from '../src/live.ts';

const campaign = (over: Partial<LiveCampaign> = {}): LiveCampaign => ({
  id: 'c1',
  name: 'Fake campaign',
  status: 'completed',
  started_at: '2026-12-17T17:23:00Z',
  sender: 'Fake Sender',
  contacts: 10,
  finished: 9,
  failed: 1,
  replied: 0,
  invites_sent: 0,
  messages_sent: 9,
  refused: 0,
  pending: 0,
  next_at: null,
  last_error: null,
  ...over,
});

test('progress counts every settled contact and never exceeds the list', () => {
  assert.equal(settled(campaign()), 10);
  assert.equal(percent(campaign()), 100);
  assert.equal(percent(campaign({ contacts: 0, finished: 0, failed: 0 })), 0);
  assert.equal(settled(campaign({ contacts: 5, finished: 9 })), 5);
});

test('the note names what is waiting, refused or failed', () => {
  assert.equal(campaignNote(campaign()), 'Fake Sender · 1 failed');
  assert.equal(
    campaignNote(
      campaign({ pending: 5, refused: 2, failed: 0, last_error: 'Provider rate limited' }),
    ),
    'Fake Sender · 5 waiting to send · 2 refused by LinkedIn · Provider rate limited',
  );
  assert.equal(campaignNote(campaign({ failed: 0, last_error: 'old error' })), 'Fake Sender');
});

test('working days, switch line and totals read plainly', () => {
  assert.equal(workingDays([1, 2, 3, 4, 5]), 'Mon–Fri');
  assert.equal(workingDays([5, 1, 3]), 'Mon, Wed, Fri');
  assert.equal(workingDays([]), 'No working days');
  const live: EngineLive = {
    generated_at: '2026-12-18T00:00:00Z',
    engine: { sending_enabled: true, pilot_mode: false },
    senders: [],
    campaigns: [campaign(), campaign({ id: 'c2', messages_sent: 24, contacts: 24 })],
  };
  assert.equal(engineLine(live), 'Sending is ON');
  assert.equal(
    engineLine({ ...live, engine: { sending_enabled: false, pilot_mode: true } }),
    'Sending is OFF · pilot mode (approved contacts only)',
  );
  assert.equal(engineLine({ ...live, engine: null }), 'Sending engine not installed');
  assert.deepEqual(totals(live), { messages: 33, invites: 0, contacts: 34 });
});

test('the connect step disappears once an account is connected', () => {
  const s = (
    status: 'active' | 'paused' | 'disconnected',
    paused_reason: string | null = null,
  ) => ({
    status,
    paused_reason,
  });
  assert.equal(connectStep([]), 'connect');
  assert.equal(connectStep([s('active')]), 'connected');
  assert.equal(connectStep([s('paused', 'Two refusals in a row')]), 'connected');
  assert.equal(connectStep([s('disconnected')]), 'reconnect');
  assert.equal(connectStep([s('paused', 'account.status.disconnected')]), 'reconnect');
});

// The database function itself, in an isolated in-memory PostgreSQL.
test('campaign_engine_live returns only the caller’s workspace', { timeout: 180_000 }, async () => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const sql = (name: string) =>
    readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id));
  `);
  await db.exec(await sql('202611240001_campaign_engine.sql'));
  await db.exec(await sql('202612170001_campaign_engine_live.sql'));
  await db.exec(
    `create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);`,
  );
  await db.exec(await sql('202612170002_campaign_engine_switch.sql'));
  await db.exec(await sql('202612170003_campaign_engine_refusals.sql'));
  await db.exec(await sql('202612180001_campaign_engine_live_view.sql'));

  const make = async (label: string, people: number) => {
    const workspace = randomUUID(),
      sender = randomUUID(),
      user = randomUUID();
    await q('insert into public.campaign_workspaces(id,name) values($1,$2)', [workspace, label]);
    await q('insert into public.campaign_members(user_id,workspace_id) values($1,$2)', [
      user,
      workspace,
    ]);
    await q(
      `insert into campaign_engine.sender_accounts(id,workspace_id,unipile_account_id,label,daily_invite_limit,daily_message_limit,execution_mode)
       values($1,$2,$3,$4,5,40,'live')`,
      [sender, workspace, `acc_fake${sender.replace(/-/g, '').slice(0, 12)}`, `${label} sender`],
    );
    const id = (
      await q('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
        workspace,
        sender,
        `${label} campaign`,
        JSON.stringify([{ type: 'message', body: 'Hello {{first_name|there}}' }]),
      ])
    )[0].v;
    await q('select public.campaign_engine_import_contacts($1,$2) v', [
      id,
      JSON.stringify(
        Array.from({ length: people }, (_, i) => ({
          linkedin_public_id: `${label}-fake-${i}`,
          first_name: `Fake${i}`,
        })),
      ),
    ]);
    await q(
      `insert into campaign_engine.sender_daily_counters(workspace_id,sender_account_id,date,execution_mode,invites_sent,messages_sent)
       values($1,$2,(now() at time zone 'America/New_York')::date,'live',0,$3)`,
      [workspace, sender, people],
    );
    return { user };
  };
  const one = await make('one', 3);
  const two = await make('two', 7);
  const as = async (user: string) => {
    await q(`select set_config('test.uid',$1,false)`, [user]);
    return (await q('select public.campaign_engine_live() v'))[0].v;
  };

  const a = await as(one.user);
  assert.deepEqual(
    a.campaigns.map((c: any) => [c.name, c.contacts, c.status]),
    [['one campaign', 3, 'draft']],
  );
  assert.deepEqual(
    a.senders.map((s: any) => [s.label, s.message_limit, s.invite_limit, s.messages_today]),
    [['one sender', 40, 5, 3]],
  );
  assert.equal(a.senders[0].hours_start, '08:30');
  assert.equal(typeof a.engine.sending_enabled, 'boolean');
  // No prospect name or message text leaves through this function.
  assert.ok(!JSON.stringify(a).includes('Fake0') && !JSON.stringify(a).includes('Hello'));

  const b = await as(two.user);
  assert.deepEqual(
    b.campaigns.map((c: any) => [c.name, c.contacts]),
    [['two campaign', 7]],
  );

  await assert.rejects(as(randomUUID()), /No Campaign workspace membership/);
  await q(`select set_config('test.uid','',false)`);
  await assert.rejects(
    q('select public.campaign_engine_live() v'),
    /No Campaign workspace membership/,
  );
  const priv = async (role: string) =>
    (
      await q(`select has_function_privilege($1,'public.campaign_engine_live()','execute') v`, [
        role,
      ])
    )[0].v;
  assert.equal(await priv('anon'), false);
  assert.equal(await priv('authenticated'), true);
});
