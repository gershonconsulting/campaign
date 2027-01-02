import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test(
  'an invitation limit holds invitations, not messages or people',
  { timeout: 120_000 },
  async () => {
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
      '202612280001_campaign_invite_hold',
    ])
      await db.exec(
        await readFile(new URL(`../supabase/migrations/${m}.sql`, import.meta.url), 'utf8'),
      );
    await q('update campaign_engine.engine_settings set pilot_mode=false');
    const at = (day: number, minute: number) =>
      new Date(Date.UTC(2026, 11, day, 15, minute)).toISOString();
    const w = randomUUID();
    await q("insert into public.campaign_workspaces values($1,'Fake Co','{}')", [w]);
    const s = await v(
      `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,timezone,execution_mode)
     values($1,'acc_fake','Fake','America/New_York','live') returning id v`,
      [w],
    );
    const c = await v(
      `select public.campaign_engine_create_campaign($1,$2,'Fake','[{"type":"invite","invite_note":""},{"type":"message","body":"Hi"}]','{}') v`,
      [w, s],
    );
    await q("update campaign_engine.campaigns set status='running',started_at=$2 where id=$1", [
      c,
      at(28, 0),
    ]);
    const add = async (slug: string, type: string, minute: number) => {
      const contact = await v(
        `insert into campaign_engine.campaign_contacts(workspace_id,campaign_id,linkedin_public_id,provider_id,state,current_step)
       values($1,$2,$3,$4,$5,$6) returning id v`,
        [
          w,
          c,
          slug,
          `ACoA_${slug}`,
          type === 'invite' ? 'looked_up' : 'connected',
          type === 'invite' ? -1 : 0,
        ],
      );
      await q(
        `insert into campaign_engine.campaign_actions(workspace_id,campaign_id,contact_id,sender_account_id,type,step_id,scheduled_for,idempotency_key)
       values($1,$2,$3,$4,$5,(select id from campaign_engine.campaign_steps where campaign_id=$2 and type=$5),$6,$7)`,
        [w, c, contact, s, type, at(28, minute), randomUUID()],
      );
      return contact;
    };
    const a = await add('one', 'invite', 1);
    const b = await add('two', 'invite', 2);
    const m = await add('three', 'message', 3);
    const claim = (now: string) => v('select campaign_engine.claim_m3($1,true) v', [now]);
    const begin = async (job: any, now: string) =>
      (
        await v('select public.campaign_engine_dispatch_begin($1,$2,$3) v', [
          job.id,
          job.claim_token,
          now,
        ])
      ).intent;
    const refuse = async (job: any, now: string) => {
      const intent = await begin(job, now);
      const r = await v(
        "select public.campaign_engine_dispatch_refused($1,403,'provider/usage_limit_reached','You have reached the limit for relation requests.',$2) v",
        [intent, now],
      );
      await q(
        "select public.campaign_engine_retry($1,$2,403,'provider/usage_limit_reached',null,$3)",
        [job.id, job.claim_token, now],
      );
      return r;
    };
    const sender = async () =>
      (await q('select status,invites_hold_until h from campaign_engine.sender_accounts'))[0];
    const free = () => q("update campaign_engine.sender_accounts set next_send_at='-infinity'");

    const first = await claim(at(28, 5));
    assert.equal(first.contact_id, a);
    assert.equal((await refuse(first, at(28, 5))).sender_paused, false);
    assert.equal((await sender()).status, 'active');
    assert.equal(new Date((await sender()).h).toISOString(), at(29, 5));
    const state = (id: string) =>
      v('select state v from campaign_engine.campaign_contacts where id=$1', [id]);
    assert.equal(await state(a), 'looked_up', 'the refused person keeps their place');

    // Messages go on at once; no invitation is tried before the hold ends.
    await free();
    const next = await claim(at(28, 20));
    assert.equal(next.contact_id, m);
    const sent = await begin(next, at(28, 20));
    await q(
      'select public.campaign_engine_dispatch_confirm($1,\'{"chat_id":"c","message_id":"m"}\',$2)',
      [sent, at(28, 20)],
    );
    await free();
    const late = await add('four', 'invite', 21);
    assert.equal(await claim(at(28, 30)), null, 'a new invitation waits too');
    assert.equal(
      await v(
        `select bool_and(scheduled_for>=$1) v from campaign_engine.campaign_actions where type='invite' and status='pending'`,
        [at(29, 5)],
      ),
      true,
    );

    // One try the next day: refused again, held again, still not paused.
    await free();
    const again = await claim(at(29, 6));
    assert.ok([a, b, late].includes(again.contact_id));
    assert.equal((await refuse(again, at(29, 6))).sender_paused, false);
    assert.equal(new Date((await sender()).h).toISOString(), at(30, 6));
    await free();
    assert.equal(await claim(at(29, 30)), null);
    assert.ok(await claim(at(30, 7)), 'invitations restart by themselves');
    await db.close();
  },
);
