import assert from 'node:assert/strict';
import test from 'node:test';
import { campaignProblem } from '../src/knowledge.ts';
import { validateCampaign, type Data } from '../src/model.ts';
import {
  isEmptySearch,
  planSteps,
  salesNavigatorUrl,
  searchFrom,
  withoutValue,
} from '../src/plan.ts';
import { INDUSTRIES, REGIONS } from '../src/salesNavigatorIds.ts';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import { salesNavigatorSource } from '../supabase/functions/_shared/prospect-lists.ts';
import { askMessages, askPlan, readPlan } from '../supabase/functions/_shared/writer.ts';
import { demoData } from './fixtures/workspace.ts';
import { confirmedKnowledge, writtenKnowledge } from './fixtures/knowledge.ts';

const answer = () => ({
  name: ' Fake  founders ',
  audience: 'Fake founders of software companies.',
  offer: 'Fake review',
  ask: 'A call',
  search: {
    titles: ['CEO', 'Founder & CEO', 'CEO'],
    excludedTitles: ['Assistant'],
    seniority: ['CXO'],
    functions: [],
    headcount: ['11-50', '51-200'],
    regions: ['france', 'Lyon'],
    industries: ['Software Development'],
    keywords: '',
    changedJobs: false,
    notCovered: ['plans to sell abroad'],
  },
  invitation: { text: 'Hi {{firstName | there}}, fake note', reason: 'Short' },
  messages: [
    { days: 0, text: 'Hi {{firstName | there}}, fake one', reason: 'Opens' },
    { days: 4, text: 'Fake two', reason: 'Adds' },
  ],
});

test('names become the ids LinkedIn knows, and unknown ones are reported', () => {
  const { search, notCovered } = searchFrom(answer().search, REGIONS, INDUSTRIES);
  assert.deepEqual(
    search.filters.find((f) => f.type === 'REGION'),
    { type: 'REGION', values: [{ id: '105015875', text: 'France' }] },
  );
  assert.deepEqual(notCovered, ['plans to sell abroad', 'Lyon']);
  assert.equal(search.filters[0].values.length, 3, 'a title given twice counts once');
});

test('the address has the format Sales Navigator writes itself', () => {
  // Worked example documented from addresses captured in Sales Navigator.
  const url = salesNavigatorUrl({
    keywords: '',
    filters: [
      {
        type: 'INDUSTRY',
        values: [
          { id: '4', text: 'Software Development' },
          { id: '104', text: 'Staffing and Recruiting', excluded: true },
        ],
      },
      {
        type: 'SENIORITY_LEVEL',
        values: [
          { id: '310', text: 'CXO' },
          { id: '300', text: 'Vice President' },
        ],
      },
    ],
  });
  assert.equal(
    url,
    'https://www.linkedin.com/sales/search/people?query=(filters%3AList((type%3AINDUSTRY%2Cvalues%3AList((id%3A4%2Ctext%3ASoftware%2520Development%2CselectionType%3AINCLUDED)%2C(id%3A104%2Ctext%3AStaffing%2520and%2520Recruiting%2CselectionType%3AEXCLUDED)))%2C(type%3ASENIORITY_LEVEL%2Cvalues%3AList((id%3A310%2Ctext%3ACXO%2CselectionType%3AINCLUDED)%2C(id%3A300%2Ctext%3AVice%2520President%2CselectionType%3AINCLUDED)))))&viewAllFilters=true',
  );
  const tricky = salesNavigatorUrl({
    keywords: '(CMO OR "Chief") NOT Fractional',
    filters: [{ type: 'CURRENT_TITLE', values: [{ text: 'VP, Sales & Growth (EMEA)' }] }],
  });
  assert.match(tricky, /keywords%3A%2528CMO%2520OR%2520%2522Chief%2522%2529%2520NOT/);
  assert.match(tricky, /VP%252C%2520Sales%2520%2526%2520Growth%2520%2528EMEA%2529/);
  assert.equal(salesNavigatorSource(tricky).url, tricky, 'the list service keeps it unchanged');
});

test('a filter can be removed, and an empty search is never a search', () => {
  const { search } = searchFrom(
    { titles: ['CEO'], excludedTitles: ['Assistant'] },
    REGIONS,
    INDUSTRIES,
  );
  assert.equal(isEmptySearch(search), false);
  const left = withoutValue(search, 'CURRENT_TITLE', search.filters[0].values[0]);
  assert.equal(isEmptySearch(left), true, 'exclusions alone match nearly everyone');
  assert.throws(() => readPlan({ ...answer(), search: { regions: ['Lyon'] } }), /who you want/);
});

test('only texts that could be sent are proposed', () => {
  const plan = readPlan(answer());
  assert.equal(plan.name, 'Fake founders');
  assert.deepEqual(
    plan.steps.map((s) => [s.type, s.days]),
    [
      ['invite', 0],
      ['message', 0],
      ['message', 4],
    ],
  );
  const bad = answer();
  bad.invitation.text = 'See https://example.com';
  bad.messages[1].text = 'At {{company | your company}}';
  const kept = readPlan(bad);
  assert.equal(kept.steps[0].text, '', 'the invitation goes without a note');
  assert.equal(kept.steps.length, 2, 'the search gives no company to fill in');
  bad.messages = [];
  assert.throws(() => readPlan(bad), /not usable/);
});

test('the writer gets the description, and only confirmed knowledge', () => {
  const d: Data = structuredClone(demoData());
  const client = d.clients[0].id;
  const words = 'Reach fake founders in France about a fake review.';
  d.knowledge = { [client]: writtenKnowledge() };
  assert.doesNotMatch(askPlan(d, client, words, []).content, /Fake offer|Fake pains/);
  d.knowledge = { [client]: confirmedKnowledge() };
  const ask = askPlan(d, client, words, [{ name: 'Deck', body: 'Fake deck text' }]);
  for (const part of [/Fake offer/, /Fake deck text/, /Reach fake founders/])
    assert.match(ask.content, part);
  assert.throws(() => askPlan(d, client, 'CEOs', []), /sentence or two/);
  assert.throws(() => askPlan(d, client, 'x'.repeat(4001), []), /4,000/);
  assert.throws(() => askPlan(d, 'other', words, []), /Unknown client/);
});

test('an approved description is the target; the offer must still be confirmed', () => {
  const d: Data = structuredClone(demoData());
  const c = d.campaigns[0];
  c.status = 'Draft';
  delete c.startedAt;
  d.senders.forEach((s) => (s.providerId = 'acc_test'));
  d.enrollments.filter((e) => e.campaignId === c.id).forEach((e) => (e.state = 'queued'));
  const plan = readPlan(answer());
  c.steps = planSteps(plan.steps);
  c.brief = { icpId: '', offer: '', ask: '', audience: plan.audience };
  d.knowledge = { [c.clientId]: writtenKnowledge() };
  assert.match(campaignProblem(d, c), /Confirm the value proposition/);
  d.knowledge = { [c.clientId]: { ...confirmedKnowledge(), icps: [] } };
  assert.equal(campaignProblem(d, c), '');
  assert.deepEqual(validateCampaign(c, d), []);
  const sent = compileCampaign(d, c.id);
  assert.deepEqual(
    sent.steps.map((s) => [s.type, s.delay_days]),
    [
      ['visit', 0],
      ['invite', 0],
      ['message', 0],
      ['message', 4],
    ],
  );
  assert.match(askMessages(d, c.id, []).content, /Fake founders of software companies/);
  c.brief.icpId = 'gone';
  assert.match(campaignProblem(d, c), /ideal customer/, 'a chosen customer wins');
});
