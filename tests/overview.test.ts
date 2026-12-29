import assert from 'node:assert/strict';
import test from 'node:test';
import { campaignPersonas, growth, growthFigures, type TitleRow } from '../src/overview.ts';

const now = new Date('2026-12-28T17:00:00Z');
test('growth keeps quiet periods, runs until today and adds up', () => {
  const daily = [
    { c: 'x', d: '2026-11-30', i: 4, a: 1, m: 0, r: 0 },
    { c: 'y', d: '2026-12-01', i: 2, a: 0, m: 3, r: 1 },
    { c: 'x', d: '2026-12-28', i: 3, a: 0, m: 0, r: 0 },
  ];
  const days = growth(daily, 'i', 'day', now);
  assert.equal(days.length, 29);
  assert.deepEqual(days.at(-1), { key: '2026-12-28', label: 'Dec 28', count: 3, total: 9 });
  const weeks = growth(daily, 'i', 'week', now);
  assert.deepEqual(
    weeks.map((w) => [w.key, w.count]),
    [
      ['2026-11-30', 6],
      ['2026-12-07', 0],
      ['2026-12-14', 0],
      ['2026-12-21', 0],
      ['2026-12-28', 3],
    ],
  );
  const months = growth(daily, 'i', 'month', now);
  assert.deepEqual(
    months.map((m) => m.count),
    [4, 5],
  );
  assert.deepEqual(growthFigures(months), {
    total: 9,
    current: 5,
    before: 4,
    change: 25,
    best: months[1],
    average: 4.5,
  });
  assert.equal(growthFigures(weeks).change, null, 'nothing to compare with');
  assert.equal(growth(daily, 'r', 'day', now).length, 29, 'every metric shares one timeline');
  assert.deepEqual(growth([], 'i', 'day', now), []);
});

test('personas group job titles by role and judge only what was sent', () => {
  const row = (t: string, n: number, m = 0, r = 0, c = 'a'): TitleRow => ({
    c,
    t,
    n,
    reached: m,
    i: 0,
    a: 0,
    m,
    r,
    ex: { name: `Fake ${t}`, company: null, slug: `fake-${t}` },
  });
  const d = campaignPersonas(
    [
      row('CEO', 6, 20, 2),
      row('Co-founder & CEO', 4, 5, 0, 'b'),
      row('CTO', 5),
      row('CFO', 3, 2),
      row('COO', 30, 25),
      row('Marketing Manager', 2, 2, 2),
      row('Plumber', 90),
      row('', 7),
      row('Show more', 4),
    ],
    new Map([['a', '01 - First']]),
  );
  assert.deepEqual(
    d.personas.map((p) => [p.name, p.people, p.verdict]),
    [
      ['COO / Operations', 30, 'silent'],
      ['CEO / President', 10, 'replies'],
      ['CTO / Technical lead', 5, 'waiting'],
      ['CFO / Finance', 3, 'early'],
      ['Other', 90, 'waiting'],
    ],
  );
  const ceo = d.personas[1];
  assert.equal(ceo.founders, 40);
  assert.deepEqual(ceo.campaigns, [
    { label: '01 - First', pct: 60 },
    { label: 'Other campaign', pct: 40 },
  ]);
  assert.equal(d.untitled, 11);
  assert.equal(d.best?.name, 'CEO / President');
});
