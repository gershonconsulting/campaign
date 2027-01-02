import type { Data } from './model.ts';

/** The two things asked first. Everything else is prepared from them, then checked by the user. */
export type Start = { linkedin: string; website: string; done?: boolean };
export const startOf = (d: Data): Start => ({
  linkedin: '',
  website: '',
  ...d.settings.onboarding,
});

/** A pasted LinkedIn address -> the public profile page, or nothing. */
export function readProfile(input: string): string {
  const slug = input
    .trim()
    .match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/([^/?#\s]+)\/?(?:[?#].*)?$/i)?.[1];
  return slug ? `https://www.linkedin.com/in/${slug}` : '';
}
/** The name in the address, readable: LinkedIn writes accents as %C3%A9. */
export function profileName(url: string): string {
  const slug = readProfile(url).split('/in/')[1] || '';
  try {
    return decodeURIComponent(slug).toLowerCase();
  } catch {
    return slug.toLowerCase();
  }
}

/** "optirelais.com" -> "https://optirelais.com/". Nothing when it is not a public website. */
export function readWebsite(input: string): string {
  const text = input.trim();
  if (!text || /\s/.test(text) || text.length > 300) return '';
  let u: URL;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return '';
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.port) return '';
  // Letters in the last part: an address made of numbers is a machine, not a website.
  if (!/^([a-z0-9-]+\.)+([a-z]{2,}|xn--[a-z0-9-]+)$/.test(u.hostname)) return '';
  if (/(^|\.)(local|localhost|internal|intranet|lan|home|corp|arpa|test|invalid)$/.test(u.hostname))
    return '';
  if (/(^|\.)linkedin\.com$/.test(u.hostname)) return '';
  u.hash = '';
  return u.href;
}
export const siteName = (url: string) => {
  const site = readWebsite(url);
  return site ? new URL(site).hostname.replace(/^www\./, '') : '';
};

export const maxReportEmails = 5;
/** Adds one address to the report. Same rule as campaign_report_targets() in the database. */
export function addReportEmail(
  list: string[],
  input: string,
): { list: string[] } | { error: string } {
  const email = input.trim().toLowerCase();
  if (email.length > 200 || !/^[^\s@,;"'<>]+@[^\s@,;"'<>]+\.[a-z]{2,}$/.test(email))
    return { error: 'This email does not look right.' };
  if (list.includes(email)) return { error: 'This address is already in the list.' };
  if (list.length >= maxReportEmails)
    return { error: `The report goes to ${maxReportEmails} people at most.` };
  return { list: [...list, email] };
}
