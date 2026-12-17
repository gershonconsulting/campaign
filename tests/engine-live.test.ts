import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// M3 database guarantees. Isolated in-memory PostgreSQL; the "provider" is only
// ever the test deciding which outcome to report. No network, no credentials.
const BASE = '2026-12-14T13:30:00Z'; // Monday, 08:30 New York.
const sql = (name: string) =>
  readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

test('M3 live dispatch engine', { timeout: 180_000 }, async (t) => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db: any = new PGlite();
  const q = async (text: string, params: unknown[] = []) => (await db.query(text, params)).rows;
  const scalar = async (text: string, params: unknown[] = []) => (await q(text, params))[0]?.v;
  const at = (minutes: number) => new Date(Date.parse(BASE) + minutes * 60_000).toISOString();
  const plan = (now = BASE) => scalar('select public.campaign_engine_plan($1) v', [now]);
  const claim = (now = BASE, live = true) =>
    scalar('select public.campaign_engine_claim($1,$2) v', [now, live]);
  const complete = (a: any, now = BASE, result: unknown = null) =>
    scalar('select public.campaign_engine_complete($1,$2,$3,$4) v', [
      a.id,
      a.claim_token,
      now,
      result === null ? null : JSON.stringify(result),
    ]);
  const begin = (a: any, now = BASE) =>
    scalar('select public.campaign_engine_dispatch_begin($1,$2,$3) v', [a.id, a.claim_token, now]);
  const confirm = (intent: string, result: unknown = {}, now = BASE) =>
    scalar('select public.campaign_engine_dispatch_confirm($1,$2,$3) v', [
      intent,
      JSON.stringify(result),
      now,
    ]);
  const release = (intent: string, now = BASE) =>
    scalar('select public.campaign_engine_dispatch_release($1,$2) v', [intent, now]);
  const contact = async (id: string) =>
    (await q('select * from campaign_engine.campaign_contacts where id=$1', [id]))[0];
  const action = async (id: string) =>
    (await q('select * from campaign_engine.campaign_actions where id=$1', [id]))[0];
  const counters = async (sender: string) =>
    (
      await q(
        'select invites_sent,messages_sent,execution_mode from campaign_engine.sender_daily_counters where sender_account_id=$1',
        [sender],
      )
    )[0];
  const intents = (actionId: string) =>
    q(
      'select id,status from campaign_engine.dispatch_intents where action_id=$1 order by created_at,id',
      [actionId],
    );

  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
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
  const switchSending = (on: boolean) =>
    q('update campaign_engine.engine_settings set sending_enabled=$1', [on]);

  type Person = { slug: string; first: string; distance?: string; overrides?: object };
  async function fixture(
    people: Person[],
    opts: { allow?: boolean; invites?: number; start?: boolean } = {},
  ) {
    const workspace = randomUUID(),
      sender = randomUUID();
    // One scenario at a time: fresh pilot list, limiter window and running set.
    await q('delete from campaign_engine.pilot_allowlist');
    await q(`update campaign_engine.api_limiter set requests='{}'`);
    await q(`update campaign_engine.campaigns set status='paused' where status='running'`);
    await q('insert into public.campaign_workspaces(id,name) values($1,$2)', [workspace, 'Test']);
    await q(
      `insert into campaign_engine.sender_accounts(id,workspace_id,unipile_account_id,label,daily_invite_limit,execution_mode)
       values($1,$2,$3,'Fake live sender',$4,'live')`,
      [sender, workspace, `acc_fake${sender.replace(/-/g, '').slice(0, 12)}`, opts.invites ?? 5],
    );
    const campaign = await scalar('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
      workspace,
      sender,
      'Fake pilot',
      JSON.stringify([
        { type: 'invite', invite_note: 'Hello {{first_name|there}}, template note' },
        { type: 'message', delay_days: 0, body: 'Thanks {{first_name|there}}, template message' },
      ]),
    ]);
    const imported = await scalar('select public.campaign_engine_import_contacts($1,$2) v', [
      campaign,
      JSON.stringify(
        people.map((p) => ({
          linkedin_public_id: p.slug,
          first_name: p.first,
          company: 'Fake Co',
          step_overrides: p.overrides,
        })),
      ),
    ]);
    const contacts = (
      await q(
        'select id,linkedin_public_id from campaign_engine.campaign_contacts where campaign_id=$1',
        [campaign],
      )
    ).sort(
      (a: any, b: any) =>
        people.findIndex((p) => p.slug.toLowerCase() === a.linkedin_public_id) -
        people.findIndex((p) => p.slug.toLowerCase() === b.linkedin_public_id),
    );
    if (opts.allow !== false)
      for (const c of contacts)
        await q(
          `insert into campaign_engine.pilot_allowlist(workspace_id,contact_id,approved_by) values($1,$2,'test approver')`,
          [workspace, c.id],
        );
    if (opts.start !== false)
      await scalar('select public.campaign_engine_start($1,$2) v', [campaign, BASE]);
    return { workspace, sender, campaign, imported, contacts: contacts.map((c: any) => c.id) };
  }
  /** Runs the live lookup for the next contact and reports the given network distance. */
  async function lookup(now: string, distance = 'SECOND_DEGREE') {
    await plan(now);
    const a = await claim(now);
    assert.equal(a.type, 'lookup');
    assert.equal(a.mode, 'live');
    assert.equal(
      await complete(a, now, {
        provider_id: `ACoA_fake_${a.public_id}`,
        network_distance: distance,
      }),
      true,
    );
    return a;
  }
  async function claimSend(now: string, type: string) {
    await plan(now);
    const a = await claim(now);
    assert.equal(a?.type, type);
    return a;
  }

  await t.test(
    'a sender is either a real account in live mode or a fake one in dry-run',
    async () => {
      const workspace = randomUUID();
      await q('insert into public.campaign_workspaces(id,name) values($1,$2)', [
        workspace,
        'Modes',
      ]);
      const add = (account: string, mode: string) =>
        q(
          `insert into campaign_engine.sender_accounts(workspace_id,unipile_account_id,label,execution_mode) values($1,$2,'x',$3)`,
          [workspace, account, mode],
        );
      await assert.rejects(add('dry-run:fake', 'live'));
      await assert.rejects(add('acc_fakeReal1', 'dry_run'));
      await assert.rejects(add('acc_fakeReal1', 'production'));
    },
  );

  await t.test(
    'kill switch: live work is never claimed unless the worker asks for it',
    async () => {
      const f = await fixture([{ slug: 'fake-kill-switch', first: 'Kay' }]);
      await plan();
      assert.equal(await claim(BASE, false), null);
      assert.equal(await scalar('select public.campaign_engine_claim($1) v', [BASE]), null);
      // The database switch is off by default: a worker asking for live work gets none.
      assert.deepEqual(await scalar('select public.campaign_engine_config() v'), {
        sending_enabled: false,
        pilot_mode: true,
      });
      assert.equal(await claim(BASE, true), null);
      await switchSending(true);
      assert.equal(await claim(BASE, false), null);
      const a = await claim(BASE, true);
      assert.equal(a.mode, 'live');
      assert.match(a.account, /^acc_fake/);
      await assert.rejects(complete(a, BASE, {}), /provider identity/);
      await assert.rejects(complete(a, BASE, { provider_id: 'dry-run:x' }), /provider identity/);
      assert.equal((await contact(f.contacts[0])).provider_id, null);
    },
  );

  await t.test('intake deduplicates and never enrolls someone from another campaign', async () => {
    const first = await fixture([{ slug: 'fake-shared-person', first: 'Sam' }]);
    assert.deepEqual(first.imported, { added: 1, duplicate: 0, already_enrolled: 0, invalid: 0 });
    const campaign = await scalar('select public.campaign_engine_create_campaign($1,$2,$3,$4) v', [
      first.workspace,
      first.sender,
      'Second campaign',
      JSON.stringify([{ type: 'message', body: 'Hello' }]),
    ]);
    const result = await scalar('select public.campaign_engine_import_contacts($1,$2) v', [
      campaign,
      JSON.stringify([
        { linkedin_public_id: 'https://www.linkedin.com/in/Fake-Shared-Person/?utm=1' },
        { linkedin_public_id: 'fake-new-person', first_name: 'New' },
        { linkedin_public_id: 'FAKE-NEW-PERSON' },
        { linkedin_public_id: '' },
        { linkedin_public_id: 'fake-bad-overrides', step_overrides: 'text' },
      ]),
    ]);
    assert.deepEqual(result, { added: 1, duplicate: 1, already_enrolled: 1, invalid: 2 });
    await scalar('select public.campaign_engine_start($1,$2) v', [campaign, BASE]).catch(() => {});
    await assert.rejects(
      scalar('select public.campaign_engine_import_contacts($1,$2) v', [first.campaign, '[]']),
      /draft/,
    );
  });

  await t.test(
    'per-contact text replaces the template and the preview shows exact text',
    async () => {
      const f = await fixture(
        [
          {
            slug: 'fake-custom',
            first: 'Ana',
            overrides: { 0: 'Ana, a note only for you', 1: 'Ana, a message only for you' },
          },
          { slug: 'fake-template', first: 'Ben' },
        ],
        { start: false },
      );
      const preview = await scalar('select public.campaign_engine_preview($1) v', [f.campaign]);
      const byName = Object.fromEntries(preview.map((p: any) => [p.name, p]));
      assert.equal(byName.Ana.steps[0].text, 'Ana, a note only for you');
      assert.equal(byName.Ana.steps[0].personalised, true);
      assert.equal(byName.Ana.steps[1].text, 'Ana, a message only for you');
      assert.equal(byName.Ben.steps[0].text, 'Hello Ben, template note');
      assert.equal(byName.Ben.steps[0].personalised, false);
      assert.equal(byName.Ben.steps[0].characters, 'Hello Ben, template note'.length);
      assert.equal(byName.Ana.on_pilot_list, true);
      // Bad per-contact text is refused before anything can start.
      const setText = (value: object) =>
        q('update campaign_engine.campaign_contacts set step_overrides=$1 where id=$2', [
          JSON.stringify(value),
          f.contacts[0],
        ]);
      const start = () =>
        scalar('select public.campaign_engine_start($1,$2) v', [f.campaign, BASE]);
      await setText({ 0: 'x'.repeat(301) });
      await assert.rejects(start(), /300 characters/);
      await setText({ 0: 'See https://example.test' });
      await assert.rejects(start(), /link/);
      await setText({ 7: 'No such step' });
      await assert.rejects(start(), /unknown step/);
      await setText({ 0: 'Ana, a note only for you', 1: 'Ana, a message only for you' });
      await start();
      // The queue interleaves lookups and sends; take whatever is due next.
      const received: Record<string, string> = {};
      for (let minute = 0; minute < 120 && Object.keys(received).length < 2; minute += 9) {
        await plan(at(minute));
        const a = await claim(at(minute));
        if (!a) continue;
        if (a.type === 'lookup') {
          await complete(a, at(minute), {
            provider_id: `ACoA_fake_${a.public_id}`,
            network_distance: 'SECOND_DEGREE',
          });
          continue;
        }
        const send = await begin(a, at(minute));
        received[(await contact(a.contact_id)).first_name] = send.text;
        await confirm(send.intent, { invite_id: `SENT_fake_${minute}` }, at(minute));
        // Message text never enters the queue log or the intent record.
        assert.ok(!JSON.stringify(await action(a.id)).includes(send.text));
        assert.ok(!JSON.stringify(await intents(a.id)).includes(send.text));
      }
      assert.deepEqual(received, {
        Ana: 'Ana, a note only for you',
        Ben: 'Hello Ben, template note',
      });
    },
  );

  await t.test(
    'pilot allow-list: five names at most, and nobody else can be dispatched',
    async () => {
      const six = Array.from({ length: 6 }, (_, i) => ({
        slug: `fake-pilot-${i}`,
        first: `P${i}`,
      }));
      const f = await fixture(six, { allow: false, start: false });
      const allow = (id: string) =>
        q(
          `insert into campaign_engine.pilot_allowlist(workspace_id,contact_id,approved_by) values($1,$2,'test approver')`,
          [f.workspace, id],
        );
      for (const id of f.contacts.slice(0, 5)) await allow(id);
      await assert.rejects(allow(f.contacts[5]), /at most 5/);
      const start = () =>
        scalar('select public.campaign_engine_start($1,$2) v', [f.campaign, BASE]);
      await assert.rejects(start(), /allow-list/);
      await q(`update campaign_engine.campaign_contacts set state='removed' where id=$1`, [
        f.contacts[5],
      ]);
      await assert.rejects(start(), /allow-list/); // still listed in the campaign
      await q('delete from campaign_engine.campaign_contacts where id=$1', [f.contacts[5]]);
      await start();
      // A contact that leaves the allow-list after start is never claimed again...
      await q('delete from campaign_engine.pilot_allowlist where contact_id=$1', [f.contacts[0]]);
      const seen = new Set<string>();
      let refused = 0;
      for (let minute = 0; minute < 200; minute += 9) {
        await plan(at(minute));
        const a = await claim(at(minute));
        if (!a) continue;
        seen.add(a.contact_id);
        if (a.type === 'lookup') {
          await complete(a, at(minute), {
            provider_id: `ACoA_fake_${a.public_id}`,
            network_distance: 'SECOND_DEGREE',
          });
        } else if (!refused) {
          // ...and one removed between claim and send is refused at the last gate.
          await q('delete from campaign_engine.pilot_allowlist where contact_id=$1', [
            a.contact_id,
          ]);
          assert.deepEqual(await begin(a, at(minute)), { refused: 'pilot' });
          assert.equal((await action(a.id)).status, 'skipped');
          assert.equal((await intents(a.id)).length, 0);
          refused++;
        } else {
          const send = await begin(a, at(minute));
          await confirm(send.intent, { invite_id: `SENT_fake_${minute}` }, at(minute));
        }
      }
      assert.equal(refused, 1);
      assert.equal(seen.size, 4);
      assert.ok(!seen.has(f.contacts[0]));
      assert.equal(
        await scalar(
          `select count(*)::int v from campaign_engine.dispatch_intents where workspace_id=$1 and status='sent'`,
          [f.workspace],
        ),
        3,
        'only the three contacts still on the allow-list were sent an invitation',
      );
      // Pilot mode is independent of the worker's kill switch: it also blocks with p_live=true.
      assert.equal(await scalar(`select pilot_mode v from campaign_engine.engine_settings`), true);
    },
  );

  await t.test(
    'intent before send: a crash after the intent never produces a second send',
    async () => {
      const f = await fixture([{ slug: 'fake-crash', first: 'Cy' }]);
      await lookup(BASE);
      const a = await claimSend(at(1), 'invite');
      const send = await begin(a, at(1));
      assert.ok(send.intent && send.provider_id === 'ACoA_fake_fake-crash');
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 1,
        messages_sent: 0,
        execution_mode: 'live',
      });
      // The same claim cannot obtain a second intent (worker retry, duplicate delivery).
      assert.deepEqual(await begin(a, at(1)), { refused: 'intent_exists' });
      assert.equal((await intents(a.id)).length, 1);
      assert.equal((await action(a.id)).status, 'failed');
      // The worker "crashed": no confirm ever arrives. The planner fences it off.
      await plan(at(20));
      assert.deepEqual(
        (await intents(a.id)).map((i: any) => i.status),
        ['ambiguous'],
      );
      const paused = await contact(f.contacts[0]);
      assert.equal(paused.paused, true);
      assert.match(paused.last_error, /Ambiguous/);
      for (const minute of [21, 60, 24 * 60, 3 * 24 * 60]) {
        await plan(at(minute));
        assert.equal(await claim(at(minute)), null, 'an ambiguous send is never retried by itself');
      }
      assert.equal(await complete(a, at(21), {}), false);
      assert.equal(
        await scalar('select public.campaign_engine_retry($1,$2,$3) v', [a.id, a.claim_token, 500]),
        false,
      );
      assert.equal(
        await scalar(
          'select count(*)::int v from campaign_engine.dispatch_intents where contact_id=$1',
          [f.contacts[0]],
        ),
        1,
      );
      // Reconcile found the invitation on LinkedIn: record it, resume the contact.
      assert.equal(await confirm(send.intent, { invite_id: 'SENT_fake_found' }, at(30)), true);
      assert.equal(await confirm(send.intent, { invite_id: 'SENT_again' }, at(31)), false);
      const after = await contact(f.contacts[0]);
      assert.equal(after.state, 'invite_sent');
      assert.equal(after.invite_id, 'SENT_fake_found');
      assert.equal(after.paused, false);
      assert.equal((await action(a.id)).status, 'done');
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 1,
        messages_sent: 0,
        execution_mode: 'live',
      });
    },
  );

  await t.test(
    'a stale claim that never reached the provider is sent exactly once after reconcile',
    async () => {
      const f = await fixture([{ slug: 'fake-not-sent', first: 'Nia' }]);
      await lookup(BASE);
      const a = await claimSend(at(1), 'invite');
      const send = await begin(a, at(1));
      await plan(at(20));
      assert.equal((await contact(f.contacts[0])).paused, true);
      // Reconcile proved nothing was sent: the action returns to the queue once.
      assert.equal(await release(send.intent, at(25)), true);
      assert.equal(await release(send.intent, at(25)), false);
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 0,
        messages_sent: 0,
        execution_mode: 'live',
      });
      const again = await claimSend(at(26), 'invite');
      assert.equal(again.id, a.id);
      const second = await begin(again, at(26));
      assert.notEqual(second.intent, send.intent);
      assert.equal(await confirm(second.intent, { invite_id: 'SENT_fake' }, at(26)), true);
      assert.deepEqual((await intents(a.id)).map((i: any) => i.status).sort(), [
        'not_sent',
        'sent',
      ]);
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 1,
        messages_sent: 0,
        execution_mode: 'live',
      });
    },
  );

  await t.test(
    'a definite refusal (429) frees the action; live sends cannot use the dry-run path',
    async () => {
      const f = await fixture([{ slug: 'fake-limited', first: 'Lee' }]);
      await lookup(BASE);
      const a = await claimSend(at(1), 'invite');
      await assert.rejects(complete(a, at(1), {}), /dispatch confirmation/);
      const send = await begin(a, at(1));
      // While the outcome is open the ordinary retry rules do not apply.
      const retry = (status: number, seconds: number | null) =>
        scalar('select public.campaign_engine_retry($1,$2,$3,$4,$5,$6) v', [
          a.id,
          a.claim_token,
          status,
          '',
          seconds,
          at(1),
        ]);
      assert.equal(await retry(429, 30), false);
      assert.equal(await release(send.intent, at(1)), true);
      assert.equal(await retry(429, 30), true);
      const queued = await action(a.id);
      assert.equal(queued.status, 'pending');
      assert.equal(queued.attempts, 0);
      assert.ok(Date.parse(queued.scheduled_for) >= Date.parse(at(1)) + 32_000);
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 0,
        messages_sent: 0,
        execution_mode: 'live',
      });
      assert.equal((await contact(f.contacts[0])).state, 'looked_up');
    },
  );

  await t.test('first-degree contacts skip the invitation and receive message 1', async () => {
    const f = await fixture([{ slug: 'fake-connected', first: 'Dee' }]);
    await lookup(BASE, 'FIRST_DEGREE');
    assert.equal((await contact(f.contacts[0])).state, 'connected');
    const a = await claimSend(at(1), 'message');
    const send = await begin(a, at(1));
    assert.equal(send.type, 'message');
    assert.equal(send.chat_id, null);
    assert.equal(send.text, 'Thanks Dee, template message');
    await confirm(send.intent, { chat_id: 'chat_fake_1', message_id: 'msg_fake_1' }, at(1));
    const done = await contact(f.contacts[0]);
    assert.equal(done.state, 'messaging');
    assert.equal(done.chat_id, 'chat_fake_1');
    assert.equal(done.invite_id, null);
    assert.deepEqual(await counters(f.sender), {
      invites_sent: 0,
      messages_sent: 1,
      execution_mode: 'live',
    });
    await plan(at(2));
    assert.equal((await contact(f.contacts[0])).state, 'finished');
  });

  await t.test('a reply that lands during a send keeps the contact stopped', async () => {
    const f = await fixture([{ slug: 'fake-replied', first: 'Rae' }]);
    await lookup(BASE, 'FIRST_DEGREE');
    const a = await claimSend(at(1), 'message');
    const send = await begin(a, at(1));
    await scalar('select public.campaign_engine_event($1,$2,$3,$4,$5) v', [
      f.contacts[0],
      'replied',
      randomUUID(),
      '{}',
      at(1),
    ]);
    assert.equal(await confirm(send.intent, { chat_id: 'chat_fake_2' }, at(1)), true);
    assert.equal((await contact(f.contacts[0])).state, 'replied');
    const b = await fixture([{ slug: 'fake-replied-early', first: 'Rex' }]);
    await lookup(BASE, 'FIRST_DEGREE');
    const queued = await claimSend(at(1), 'message');
    await scalar('select public.campaign_engine_event($1,$2,$3,$4,$5) v', [
      b.contacts[0],
      'replied',
      randomUUID(),
      '{}',
      at(1),
    ]);
    const refused = await begin(queued, at(1));
    assert.ok(refused.refused, 'no intent once the contact replied');
    assert.equal((await intents(queued.id)).length, 0);
  });

  await t.test('pilot daily cap and working hours hold at the last gate', async () => {
    const f = await fixture(
      Array.from({ length: 3 }, (_, i) => ({ slug: `fake-cap-${i}`, first: `Cap${i}` })),
      { invites: 2 },
    );
    let sent = 0;
    for (let minute = 0; minute < 9 * 60; minute += 9) {
      await plan(at(minute));
      const a = await claim(at(minute));
      if (!a) continue;
      if (a.type === 'lookup') {
        await complete(a, at(minute), {
          provider_id: `ACoA_fake_${a.public_id}`,
          network_distance: 'SECOND_DEGREE',
        });
        continue;
      }
      const send = await begin(a, at(minute));
      if (!send.intent) continue;
      await confirm(send.intent, { invite_id: `SENT_fake_${sent}` }, at(minute));
      sent++;
    }
    assert.equal(sent, 2, 'the third invitation waits for the next day');
    assert.deepEqual(await counters(f.sender), {
      invites_sent: 2,
      messages_sent: 0,
      execution_mode: 'live',
    });
    const waiting = (
      await q(
        `select scheduled_for from campaign_engine.campaign_actions where campaign_id=$1 and status='pending'`,
        [f.campaign],
      )
    )[0];
    assert.ok(Date.parse(waiting.scheduled_for) >= Date.parse('2026-12-15T13:30:00Z'));
    // Cap lowered between claim and send: refused, not sent.
    const g = await fixture([{ slug: 'fake-gate', first: 'Gil' }]);
    await lookup(BASE);
    const a = await claimSend(at(1), 'invite');
    assert.deepEqual(await begin(a, '2026-12-14T23:30:00Z'), { refused: 'stale_claim' });
    const again = await claimSend(at(20), 'invite');
    await q(`update campaign_engine.sender_accounts set status='paused' where id=$1`, [g.sender]);
    assert.deepEqual(await begin(again, at(20)), { refused: 'gate' });
    assert.equal((await intents(again.id)).length, 0);
  });

  await t.test('every provider request is metered by the one database limiter', async () => {
    await fixture(
      Array.from({ length: 5 }, (_, i) => ({ slug: `fake-meter-${i}`, first: `M${i}` })),
    );
    // Five lookups plus four other provider calls (status, hosted auth, list reads).
    let claimed = 0;
    await plan();
    for (let i = 0; i < 5; i++) {
      const a = await claim(BASE);
      if (a) {
        claimed++;
        await complete(a, BASE, {
          provider_id: `ACoA_fake_${a.public_id}`,
          network_distance: 'SECOND_DEGREE',
        });
      }
    }
    assert.equal(claimed, 5);
    await q(
      `update campaign_engine.api_limiter set requests=array(select clock_timestamp()-interval '1 second' from generate_series(1,5))`,
    );
    for (let i = 0; i < 3; i++)
      assert.equal(await scalar('select public.campaign_engine_reserve_provider() v'), 0);
    const wait = await scalar('select public.campaign_engine_reserve_provider() v');
    assert.ok(wait > 0 && wait <= 60, 'the ninth request inside 60 s must wait');
    assert.equal(
      await scalar(
        `select has_function_privilege('authenticated','public.campaign_engine_dispatch_begin(uuid,uuid,timestamptz)','execute') v`,
      ),
      false,
    );
    assert.equal(
      await scalar(
        `select has_function_privilege('anon','public.campaign_engine_preview(uuid)','execute') v`,
      ),
      false,
    );
  });

  await t.test(
    'refusals are recorded with their reason; two in a row pause the sender',
    async () => {
      const f = await fixture(
        Array.from({ length: 3 }, (_, i) => ({ slug: `fake-refused-${i}`, first: `R${i}` })),
      );
      const refuse = (intent: string, now: string) =>
        scalar('select public.campaign_engine_dispatch_refused($1,$2,$3,$4,$5) v', [
          intent,
          429,
          'errors/limit',
          'Weekly invitation limit reached. ' + 'x'.repeat(400),
          now,
        ]);
      const sender = async () =>
        (
          await q('select status,paused_reason from campaign_engine.sender_accounts where id=$1', [
            f.sender,
          ])
        )[0];
      const nextSend = async (from: number) => {
        for (let minute = from; minute < from + 120; minute += 9) {
          await plan(at(minute));
          const a = await claim(at(minute));
          if (!a) continue;
          if (a.type === 'lookup') {
            await complete(a, at(minute), {
              provider_id: `ACoA_fake_${a.public_id}`,
              network_distance: 'SECOND_DEGREE',
            });
            continue;
          }
          return { a, minute, send: await begin(a, at(minute)) };
        }
        throw new Error('no send became due');
      };
      // One refusal: reason stored, intent released, counter returned, sender still active.
      const one = await nextSend(0);
      assert.deepEqual(await refuse(one.send.intent, at(one.minute)), {
        released: true,
        refusals_in_a_row: 1,
        sender_paused: false,
      });
      const stored = (
        await q('select status,refusal from campaign_engine.dispatch_intents where id=$1', [
          one.send.intent,
        ])
      )[0];
      assert.equal(stored.status, 'not_sent');
      assert.equal(stored.refusal.status, 429);
      assert.equal(stored.refusal.code, 'errors/limit');
      assert.equal(stored.refusal.detail.length, 300);
      assert.deepEqual(await counters(f.sender), {
        invites_sent: 0,
        messages_sent: 0,
        execution_mode: 'live',
      });
      assert.deepEqual(await refuse(one.send.intent, at(one.minute)), { released: false });
      await scalar('select public.campaign_engine_retry($1,$2,$3,$4,$5,$6) v', [
        one.a.id,
        one.a.claim_token,
        429,
        'errors/limit',
        60,
        at(one.minute),
      ]);
      // A confirmed send in between resets the streak.
      const two = await nextSend(one.minute + 9);
      await confirm(two.send.intent, { invite_id: 'SENT_fake_between' }, at(two.minute));
      const three = await nextSend(two.minute + 9);
      assert.equal((await refuse(three.send.intent, at(three.minute))).refusals_in_a_row, 1);
      await scalar('select public.campaign_engine_retry($1,$2,$3,$4,$5,$6) v', [
        three.a.id,
        three.a.claim_token,
        429,
        'errors/limit',
        60,
        at(three.minute),
      ]);
      assert.equal((await sender()).status, 'active');
      // The second refusal in a row pauses the sender: nothing more is claimed.
      const four = await nextSend(three.minute + 9);
      assert.deepEqual(await refuse(four.send.intent, at(four.minute)), {
        released: true,
        refusals_in_a_row: 2,
        sender_paused: true,
      });
      assert.deepEqual(await sender(), { status: 'paused', paused_reason: 'provider_refusals' });
      await scalar('select public.campaign_engine_retry($1,$2,$3,$4,$5,$6) v', [
        four.a.id,
        four.a.claim_token,
        429,
        'errors/limit',
        60,
        at(four.minute),
      ]);
      for (const later of [four.minute + 30, four.minute + 24 * 60]) {
        await plan(at(later));
        assert.equal(await claim(at(later)), null, 'a paused sender is never claimed');
      }
      assert.equal(
        await scalar(
          `select has_function_privilege('authenticated','public.campaign_engine_dispatch_refused(uuid,int,text,text,timestamptz)','execute') v`,
        ),
        false,
      );
    },
  );

  await t.test('scheduler secret is checked against Vault, by digest, 32+ characters', async () => {
    const ok = (secret: string | null) =>
      scalar('select public.campaign_engine_cron_ok($1) v', [secret]);
    const secret = 'fake-vault-scheduler-secret-for-isolated-tests';
    assert.equal(await ok(secret), false, 'no secret configured');
    await q(`insert into vault.decrypted_secrets values('campaign_engine_cron_secret','short')`);
    assert.equal(await ok('short'), false);
    await q(`update vault.decrypted_secrets set decrypted_secret=$1`, [secret]);
    assert.equal(await ok(secret), true);
    assert.equal(await ok(secret + 'x'), false);
    assert.equal(await ok(null), false);
    for (const fn of ['campaign_engine_cron_ok(text)', 'campaign_engine_config()'])
      assert.equal(
        await scalar(`select has_function_privilege('anon','public.${fn}','execute') v`),
        false,
      );
  });

  await db.close();
});
