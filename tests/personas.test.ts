import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyKnowledge, sectionsOf, statusOf } from '../src/knowledge.ts';
import { countryOf, industryOf, roleOf, sizeOf, suggestPersonas } from '../src/personas.ts';

const lead = (title: string, industry: string, size = '11-50', geo = 'Boston, United States') => ({
  title,
  industry,
  size,
  geo,
});
const many = (n: number, ...a: Parameters<typeof lead>) =>
  Array.from({ length: n }, () => lead(...a));

test('titles, industries, sizes and places are read as in Radar', () => {
  assert.equal(roleOf('Founder & CEO'), 'CEO / President');
  assert.equal(roleOf('Co-founder & CTO'), 'CTO / Technical lead');
  assert.equal(roleOf('Co-Founder'), 'Founder');
  assert.equal(roleOf('Vice President'), 'CEO / President');
  assert.equal(roleOf(' '), '');
  assert.equal(industryOf('IT Services and IT Consulting'), 'Software & AI');
  assert.equal(industryOf(''), '');
  assert.deepEqual(['2-10', '1,001-5,000', 'myself only'].map(sizeOf), ['1-10', '1000+', '']);
  assert.equal(countryOf('San Francisco Bay Area'), 'United States');
  assert.equal(countryOf('Greater Paris Metropolitan Region'), 'France');
  assert.equal(countryOf('Madrid, Spain'), 'Spain');
  assert.equal(countryOf('Greater Oslo Region'), '', 'never guessed');
});

test('a suggestion needs three people who share a role', () => {
  const found = suggestPersonas([
    ...many(6, 'Co-founder & CEO', 'Software Development'),
    lead('CFO', 'Insurance'),
    lead('CFO', 'Retail'),
    lead('Finance Director', ''),
    ...many(2, 'Talent Partner', 'Insurance'),
    ...many(4, 'Startup Helper', 'Insurance'),
  ]);
  assert.deepEqual(
    found.map((p) => [p.name, p.people, p.share]),
    [
      ['CEO / President · Software & AI', 6, 40],
      ['CFO / Finance · Mixed industries', 3, 20],
    ],
  );
  assert.match(found[0].description, /Software Development; 11-50 employees; United States\n/);
  assert.match(
    found[0].description,
    /Role and seniority: CEO \/ President, usually also a founder\n/,
  );
  assert.match(found[0].description, /\nPains:\n/, 'what the leads cannot tell stays open');
  assert.deepEqual(suggestPersonas([]), []);
});

test('an added suggestion still has to be confirmed', () => {
  const [p] = suggestPersonas(many(3, 'CEO', 'Insurance'));
  const k = { ...emptyKnowledge(), icps: [{ id: 'a', name: p.name, description: p.description }] };
  assert.equal(statusOf(k, sectionsOf(k)[1]), 'pending');
});
