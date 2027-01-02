import type { Campaign, Data, Sender } from './model.ts';

/** The page where people pick a time with one person. For a connected sender, `id` is the sender's. */
export type BookingLink = { id: string; name: string; url: string };

/** The call to action in a message. Replaced by the link when the campaign starts. */
export const BOOKING = '{{bookingLink}}';
export const usesBooking = (text: string) => /\{\{\s*bookingLink\s*(\||\}\})/.test(text);

/** A pasted address -> the public booking page, or what to paste instead. */
export function readBookingUrl(input: string): { url: string } | { error: string } {
  const bad = { error: 'Paste the full address of your booking page.' };
  const text = input.trim();
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
  } catch {
    return bad;
  }
  if (u.protocol === 'http:') u.protocol = 'https:';
  if (
    u.protocol !== 'https:' ||
    !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(u.hostname) ||
    u.username ||
    u.password ||
    /[\s{}]/.test(text) ||
    u.href.length > 500
  )
    return bad;
  // Pages only their owner can open: a prospect would land on a sign-in page.
  if (
    /(^|\.)calendly\.com$/.test(u.hostname) &&
    /^\/($|app\/|event_types|scheduled_events|login|signup)/.test(u.pathname)
  )
    return {
      error: 'This is your own Calendly account. Paste the link you share, like calendly.com/name.',
    };
  if (u.hostname === 'calendar.google.com' && !u.pathname.includes('/appointments/'))
    return {
      error:
        'This is your own Google Calendar. Paste the link of your booking page (appointment schedule).',
    };
  return { url: u.href };
}

export function bookingKind(url: string): string {
  const read = readBookingUrl(url);
  if ('error' in read) return '';
  const host = new URL(read.url).hostname;
  if (/(^|\.)calendly\.com$/.test(host)) return 'Calendly';
  if (['calendar.app.google', 'calendar.google.com'].includes(host)) return 'Google Calendar';
  return 'Other calendar';
}

export const bookingLinks = (d: Data): BookingLink[] => d.settings.bookingLinks || [];

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
/** A sender's own link. One saved under their name before LinkedIn was connected counts. */
export const senderBooking = (d: Data, s?: Sender) =>
  s &&
  (bookingLinks(d).find((b) => b.id === s.id) || bookingLinks(d).find((b) => same(b.name, s.name)));

/** One line per person: every sender, with a link or not, then people not connected yet. */
export function bookingRows(d: Data): BookingLink[] {
  const own = d.senders.map((s) => ({
    id: senderBooking(d, s)?.id || s.id,
    name: s.name,
    url: senderBooking(d, s)?.url || '',
  }));
  return [...own, ...bookingLinks(d).filter((b) => !own.some((o) => o.id === b.id))];
}

/** The link this campaign's messages carry: the one chosen in the campaign, else the sender's.
 * Never somebody else's by default. */
export function campaignBooking(d: Data, c: Campaign): string {
  const link = c.bookingId
    ? bookingLinks(d).find((b) => b.id === c.bookingId)
    : senderBooking(
        d,
        d.senders.find((s) => s.id === c.senderId),
      );
  const read = readBookingUrl(link?.url || '');
  return 'url' in read ? read.url : '';
}

/** Why the campaign cannot start with the booking link its messages use, or null. */
export function bookingProblem(d: Data, c: Campaign): string | null {
  const texts = (types: string[]) =>
    c.steps.filter((s) => types.includes(s.type)).flatMap((s) => [s.body, ...s.variants]);
  if (texts(['invite']).some(usesBooking))
    return 'Put the booking link in a message, not in the invitation.';
  if (!texts(['message', 'inmail']).some(usesBooking) || campaignBooking(d, c)) return null;
  const sender = d.senders.find((s) => s.id === c.senderId);
  return `A message uses the booking link, but ${sender && !c.bookingId ? `${sender.name} has none` : 'none is set for this campaign'}. Add it in Settings, under LinkedIn account.`;
}
