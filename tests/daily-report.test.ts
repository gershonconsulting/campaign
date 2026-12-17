import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  html,
  problems,
  type Report,
  shortDay,
  subject,
} from '../supabase/functions/_shared/daily-report.ts';

const load = (): Report =>
  JSON.parse(readFileSync(new URL('./fixtures/daily-report.json', import.meta.url), 'utf8'));

test('subject follows the Gershon standard and flags problems', () => {
  assert.equal(
    subject(load()),
    'Campaigns by Gershon.AI - Gershon Consulting - Daily report Dec 17 - ⚠ 3 items to check · 3 messages · 2 invitations · 1 acceptance · 1 reply',
  );
});

test('a clean day has no warning in the subject and a green banner', () => {
  const r = load();
  r.kpi.today.refused = 0;
  r.kpi.total.ambiguous = 0;
  r.errors = [];
  assert.deepEqual(problems(r), []);
  assert.ok(!subject(r).includes('⚠'));
  assert.ok(html(r).includes('Nothing to check today'));
});

test('sending off and a paused sender are reported first', () => {
  const r = load();
  r.engine.sending_enabled = false;
  r.senders[0].status = 'paused';
  r.senders[0].paused_reason = 'two refusals in a row';
  const list = problems(r);
  assert.match(list[0], /Sending is switched off/);
  assert.match(list[1], /Sender One.*paused: two refusals in a row/);
  assert.ok(html(r).includes('Sending <b>OFF</b>'));
});

test('refusal reason is shown, or said to be missing', () => {
  const r = load();
  assert.ok(
    problems(r).some((p) =>
      p.includes('2 sends refused by LinkedIn today (errors/too_many_requests)'),
    ),
  );
  r.activity.forEach((a) => (a.reason = null));
  assert.ok(problems(r).some((p) => p.includes('(reason not recorded)')));
});

test('database text is escaped in the email', () => {
  const out = html(load());
  assert.ok(out.includes('Test &lt;Person&gt;'));
  assert.ok(out.includes('Acme &amp; Co'));
  assert.ok(!out.includes('Test <Person>'));
});

test('numbers, rates and times are rendered', () => {
  const out = html(load(), { test: true });
  assert.ok(out.includes('Acceptance rate 25%')); // 2 accepted of 8 invitations
  assert.ok(out.includes('Reply rate 7%')); // 1 reply of 14 people reached
  assert.ok(out.includes('12:25 PM')); // 17:25 UTC shown in New York time
  assert.ok(out.includes('· TEST'));
  assert.ok(!out.includes('not detected yet'));
});

test('the missing-tracking note shows while nothing has been detected', () => {
  const r = load();
  r.kpi.total.accepted = 0;
  r.kpi.total.replies = 0;
  assert.ok(html(r).includes('not detected yet'));
});

test('an empty day renders without data', () => {
  const r = load();
  r.activity = [];
  r.campaigns = [];
  r.senders = [];
  const out = html(r);
  assert.ok(out.includes('Nothing was sent today.'));
  assert.ok(out.includes('No campaign yet'));
  assert.equal(shortDay('2027-01-04'), 'Jan 4');
});
