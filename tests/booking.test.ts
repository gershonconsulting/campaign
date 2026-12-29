import test from 'node:test';
import assert from 'node:assert/strict';
import { compileCampaign } from '../supabase/functions/_shared/launch.ts';
import {
  BOOKING,
  bookingKind,
  bookingProblem,
  bookingRows,
  campaignBooking,
  readBookingUrl,
} from '../src/booking.ts';
import { draftFrom } from '../src/duplicate.ts';
import { newStep, validateCampaign, type Campaign, type Data } from '../src/model.ts';
import { emptyWorkspace } from '../src/workspace.ts';
import { confirmedKnowledge } from './fixtures/knowledge.ts';

const sender = (id: string, name: string) => ({
  id,
  clientId: 'main',
  name,
  initials: 'F',
  status: 'Connected' as const,
  accountType: 'LinkedIn',
  timezone: 'Europe/Paris',
  limits: { invite: 5, message: 20 },
  providerId: `acc_${id}`,
});
const setup = (body: string, over: Partial<Campaign> = {}): { d: Data; c: Campaign } => {
  const c = {
    ...draftFrom(
      { ...emptyWorkspace(), clients: [{ id: 'main', name: 'Fake Co', key: 'F' }] },
      '1 - Fake',
      [
        { ...newStep('message'), body: 'Hi {{firstName | there}}' },
        { ...newStep('message'), body },
        newStep('end'),
      ],
    ),
    senderId: 's1',
    ...over,
  };
  const d: Data = {
    ...emptyWorkspace(),
    clients: [{ id: 'main', name: 'Fake Co', key: 'F' }],
    senders: [sender('s1', 'Fake One'), sender('s2', 'Fake Two')],
    campaigns: [c],
    people: [
      {
        id: 'p1',
        firstName: 'Alex',
        lastName: 'Person',
        title: 'CEO',
        company: '',
        linkedinUrl: 'https://www.linkedin.com/in/fake-1',
        country: '',
        city: '',
        grade: '',
        score: 0,
        owner: '',
        language: '',
        connected: false,
        source: 'CSV',
      },
    ],
    enrollments: [
      {
        id: 'e1',
        campaignId: c.id,
        personId: 'p1',
        state: 'queued',
        step: 0,
        nextAt: '',
        skipReason: '',
      },
    ],
    knowledge: { main: confirmedKnowledge() },
  };
  return { d, c };
};
const link = (id: string, name: string, url = `https://calendly.com/${id}`) => ({ id, name, url });

test('Calendly, Google Calendar and any other booking page are accepted', () => {
  for (const [input, url, kind] of [
    ['calendly.com/fake/30min', 'https://calendly.com/fake/30min', 'Calendly'],
    [
      ' https://calendar.app.google/Abc123 ',
      'https://calendar.app.google/Abc123',
      'Google Calendar',
    ],
    [
      'https://calendar.google.com/calendar/u/0/appointments/schedules/AcZ1?gv=true',
      'https://calendar.google.com/calendar/u/0/appointments/schedules/AcZ1?gv=true',
      'Google Calendar',
    ],
    ['http://www.example.com/calendar', 'https://www.example.com/calendar', 'Other calendar'],
  ]) {
    assert.deepEqual(readBookingUrl(input), { url });
    assert.equal(bookingKind(url), kind);
  }
});

test('addresses a prospect could not use are refused', () => {
  for (const bad of [
    '',
    'my calendar',
    'calendly',
    'javascript:alert(1)',
    'https://a:b@example.com/x',
    'https://example.com/{{firstName}}',
    'mailto:fake@example.com',
  ])
    assert.ok('error' in readBookingUrl(bad), bad);
  for (const own of ['calendly.com', 'https://calendly.com/app/scheduling/meeting_types'])
    assert.match(JSON.stringify(readBookingUrl(own)), /your own Calendly/);
  assert.match(
    JSON.stringify(readBookingUrl('https://calendar.google.com/calendar/u/0/r/week')),
    /your own Google Calendar/,
  );
});

test("a message carries the sender's own link, never somebody else's", () => {
  const { d, c } = setup(`Pick a time: ${BOOKING}`);
  d.settings.bookingLinks = [link('s2', 'Fake Two')];
  assert.equal(campaignBooking(d, c), '');
  assert.match(bookingProblem(d, c)!, /Fake One has none.*Settings/);
  d.settings.bookingLinks.push(link('s1', 'Fake One'));
  assert.equal(bookingProblem(d, c), null);
  assert.deepEqual(validateCampaign(c, d), []);
  assert.deepEqual(compileCampaign(d, c.id).contacts[0].step_overrides, {
    '0': 'Hi Alex',
    '1': 'Pick a time: https://calendly.com/s1',
  });
});

test('without the link the campaign does not start, and the reason is said once', () => {
  const { d, c } = setup(`Pick a time: ${BOOKING}`);
  assert.deepEqual(validateCampaign(c, d), [bookingProblem(d, c)]);
  assert.throws(() => compileCampaign(d, c.id), /booking link/);
  c.steps[1].body = 'Pick a time: {{ bookingLink | soon }}';
  assert.match(validateCampaign(c, d).join(), /booking link/);
  c.steps[1].body = 'No link here';
  assert.deepEqual(validateCampaign(c, d), []);
});

test('a link saved before LinkedIn is connected is found by name afterwards', () => {
  const { d, c } = setup(BOOKING);
  d.settings.bookingLinks = [link('early', ' fake one ')];
  assert.equal(campaignBooking(d, c), 'https://calendly.com/early');
  assert.deepEqual(
    bookingRows(d).map((r) => [r.id, r.url]),
    [
      ['early', 'https://calendly.com/early'],
      ['s2', ''],
    ],
  );
});

test('a campaign can use the link of a person who is not connected; a removed link stops it', () => {
  const { d, c } = setup(BOOKING, { bookingId: 'x' });
  d.settings.bookingLinks = [link('s1', 'Fake One'), link('x', 'Fake Three')];
  assert.equal(campaignBooking(d, c), 'https://calendly.com/x');
  d.settings.bookingLinks.pop();
  assert.match(bookingProblem(d, c)!, /none is set for this campaign/);
});

test('the link never goes in an invitation note', () => {
  const { d, c } = setup('Hello');
  d.settings.bookingLinks = [link('s1', 'Fake One')];
  c.steps.unshift({ ...newStep('invite'), body: `Hi ${BOOKING}` });
  assert.match(bookingProblem(d, c)!, /not in the invitation/);
});
