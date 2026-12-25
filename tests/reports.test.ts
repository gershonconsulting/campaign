import assert from 'node:assert/strict';
import test from 'node:test';
import { newYorkDay, ownCampaigns, reportPeriod } from '../src/results.ts';

const now = new Date('2026-12-25T17:00:00Z');
const dates = (p: ReturnType<typeof reportPeriod>) => p && [p.from, p.to, p.prevFrom, p.prevTo];

test('a weekly report runs Monday to Sunday and compares with the week before', () => {
  assert.deepEqual(dates(reportPeriod('week', 1, now)), [
    '2026-12-14',
    '2026-12-20',
    '2026-12-07',
    '2026-12-13',
  ]);
  assert.deepEqual(dates(reportPeriod('week', 0, now)), [
    '2026-12-21',
    '2026-12-24',
    '2026-12-14',
    '2026-12-17',
  ]);
  const sunday = new Date('2026-12-27T17:00:00Z');
  assert.equal(reportPeriod('week', 0, sunday)!.from, '2026-12-21');
});

test('the current month compares with the same days, a finished month with the whole month', () => {
  assert.deepEqual(dates(reportPeriod('month', 0, now)), [
    '2026-12-01',
    '2026-12-24',
    '2026-11-01',
    '2026-11-24',
  ]);
  assert.deepEqual(dates(reportPeriod('month', 1, new Date('2027-01-31T17:00:00Z'))), [
    '2026-12-01',
    '2026-12-31',
    '2026-11-01',
    '2026-11-30',
  ]);
  // February is shorter: never spill over into March.
  assert.equal(reportPeriod('month', 0, new Date('2027-03-31T17:00:00Z'))!.prevTo, '2027-02-28');
});

test('a period without a full day yet has no report', () => {
  assert.equal(reportPeriod('week', 0, new Date('2026-12-28T17:00:00Z')), null);
  assert.equal(reportPeriod('month', 0, new Date('2027-01-01T17:00:00Z')), null);
});

test('days are New York days', () => {
  assert.equal(newYorkDay('2026-12-21T03:00:00Z'), '2026-12-20');
  // Late on December 31 in New York is still December, though it is January in UTC.
  assert.equal(reportPeriod('month', 0, new Date('2027-01-01T03:00:00Z'))!.from, '2026-12-01');
});

test('reports count our own visible campaigns only, never Botdog', () => {
  const row = (c: string) => ({ c, d: '2026-12-17', i: 1, a: 1, m: 1, r: 1 });
  const own = ownCampaigns({
    generated_at: '',
    campaigns: [
      { id: 'ours', source: 'campaign' },
      { id: 'hidden', source: 'campaign', hidden: true },
      { id: 'botdog', source: 'botdog' },
    ] as any,
    daily: [row('ours'), row('hidden'), row('botdog'), row('unknown')],
  });
  assert.deepEqual(
    own.campaigns.map((c) => c.id),
    ['ours'],
  );
  assert.deepEqual(own.daily, [row('ours')]);
});
