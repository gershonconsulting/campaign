import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const PERSON =
  'This user has already handled a request from you in the past 3 weeks. Please wait until you can send a new one.';

test('a refusal about one person does not pause the account', { timeout: 120_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (s: string, p: unknown[] = []) => (await db.query(s, p)).rows;
  const v = async (s: string, p: unknown[] = []) => (await q(s, p))[0]?.v;
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create table public.campaign_workspaces(id uuid primary key,name text not null,data jsonb not null default '{}',revision bigint not null default 0,updated_at timestamptz not null default now());
    create table public.campaign_members(user_id uuid primary key,workspace_id uuid references public.campaign_workspaces(id),role text not null default 'owner');
    create schema auth; create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    create schema vault; create table vault.decrypted_secrets(name text,decrypted_secret text);
  `);
  for (const m of [
    '202611240001_campaign_engine',
    '202612170001_campaign_engine_live',
    '202612170002_campaign_engine_switch',
    '202612170003_campaign_engine_refusals',
    '202612250003_campaign_person_refusals',
  ])
    await db.exec(
      await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
    );
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 28, 15, minute)).toISOString();

  // A live account with its own claimed invitations, one per refusal.
  const account = async () => {
    const w = randomUUID();
    await q("insert into public.campaign_workspaces values($1,'Fake Co','{}')", [w]);
    const s = await v(
      `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,execution_mode)
       values($1,$2,'Fake','America/New_York','live') returning id v`,
      [w, `acc_${w.replaceAll('-', '')}`],
    );
    const c = await v(
      `select public.campaign_engine_create_campaign($1,$2,'Fake','[{"type":"invite","invite_note":""},{"type":"message","body":"Hi"}]','{}') v`,
      [w, s],
    );
    let n = 0;
    const refuse = async (status: number, code: string, detail: string) => {
      const minute = n++;
      await q(
        "update campaign_engine.campaign_actions set status='failed' where sender_account_id=$1 and status='claimed'",
        [s],
      );
      const contact = await v(
        `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id) values($1,$2,$3) returning id v`,
        [w, c, `fake-${w}-${minute}`],
      );
      const action = await v(
        `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,status,claimed_at,claim_token,idempotency_key)
         values($1,$2,$3,$4,'invite',(select id from campaign_engine.campaign_steps where campaign_id=$2 and type='invite'),$5,'claimed',$5,gen_random_uuid(),$6) returning id v`,
        [w, c, contact, s, at(minute), randomUUID()],
      );
      const intent = await v(
        `insert into campaign_engine.dispatch_intents(workspace_id,action_id,contact_id,sender_account_id,type,provider_id,body_sha256,counter_date,status,created_at)
         values($1,$2,$3,$4,'invite',$5,repeat('0',64),'2026-12-28','intent',$6) returning id v`,
        [w, action, contact, s, `ACoA_${contact}`, at(minute)],
      );
      return v('select public.campaign_engine_dispatch_refused($1,$2,$3,$4,$5) v', [
        intent,
        status,
        code,
        detail,
        at(minute),
      ]);
    };
    const status = () => v('select status v from campaign_engine.sender_accounts where id=$1', [s]);
    const resume = () =>
      q(
        "update campaign_engine.sender_accounts set status='active',paused_reason=null where id=$1",
        [s],
      );
    return { refuse, status, resume };
  };
  const person = ['provider/unprocessable_entity', PERSON] as const;

  await t.test('several people in a row: the reason is kept and the account stays on', async () => {
    const a = await account();
    for (let i = 0; i < 4; i++)
      assert.deepEqual(await a.refuse(422, ...person), {
        released: true,
        refusals_in_a_row: 0,
        sender_paused: false,
      });
    assert.equal(await a.status(), 'active');
  });

  await t.test('two account-wide refusals pause, also with a person in between', async () => {
    const a = await account();
    assert.equal((await a.refuse(429, 'errors/limit', 'Weekly limit')).sender_paused, false);
    assert.equal((await a.refuse(422, ...person)).refusals_in_a_row, 1);
    assert.equal((await a.refuse(429, 'errors/limit', 'Weekly limit')).sender_paused, true);
    assert.equal(await a.status(), 'paused');
    // Resumed by hand: a refusal about one person does not pause it again.
    await a.resume();
    assert.equal((await a.refuse(422, ...person)).sender_paused, false);
    assert.equal(await a.status(), 'active');
  });

  await t.test('an unclear reason counts as account-wide', async () => {
    for (const [status, detail] of [
      [422, ''],
      [422, 'cannot_resend_yet'],
      [429, PERSON],
    ] as const) {
      const a = await account();
      await a.refuse(status, 'provider/unprocessable_entity', detail);
      assert.equal(
        (await a.refuse(status, 'provider/unprocessable_entity', detail)).sender_paused,
        true,
        `${status} ${detail}`,
      );
    }
  });

  await db.close();
});
