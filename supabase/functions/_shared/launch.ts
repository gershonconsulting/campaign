import {
  type Data,
  type Side,
  hasSides,
  sideSteps,
  normalizeUrl,
  renderVariables,
  stepLabels,
  validateCampaign,
} from '../../../src/model.ts';
import { campaignBooking } from '../../../src/booking.ts';
import { blacklisted } from '../../../src/engine.ts';

export class LaunchError extends Error {}

/** linkedin.com/in/<this>, as the sending engine stores it; null when it cannot be read. */
function publicId(linkedinUrl: string): string | null {
  const slug = normalizeUrl(linkedinUrl)?.split('/in/')[1];
  if (!slug) return null;
  try {
    return decodeURIComponent(slug);
  } catch {
    return null;
  }
}

/** The people of this workspace picked in the app, for the engine to stop. All of them or none. */
export function publicIds(data: Data, personIds: unknown): string[] {
  if (!Array.isArray(personIds) || !personIds.length || personIds.length > 5000)
    throw new LaunchError('Select at least one prospect.');
  const people = new Map(data.people.map((p) => [p.id, p]));
  return [...new Set(personIds)].map((id) => {
    const slug = publicId(people.get(id)?.linkedinUrl || '');
    if (!slug) throw new LaunchError('A selected prospect could not be found. Reload the page.');
    return slug;
  });
}

/**
 * A draft from the app -> what the sending engine runs. Every contact's text is
 * rendered here, so what is stored is exactly what will be sent. Anything the
 * engine cannot do faithfully is refused rather than approximated.
 */
export function compileCampaign(data: Data, campaignId: string) {
  const campaign = data.campaigns.find((c) => c.id === campaignId);
  if (!campaign) throw new LaunchError('Campaign not found.');
  if (campaign.status !== 'Draft') throw new LaunchError('Only a draft campaign can be started.');
  if (campaign.conditionalWorkflow)
    throw new LaunchError('Conditional workflows are preview only.');
  const errors = validateCampaign(campaign, data);
  if (errors.length) throw new LaunchError(errors[0]);
  if (campaign.startAt && new Date(campaign.startAt) > new Date())
    throw new LaunchError('Scheduled starts are not available yet. Clear the start date.');
  if (campaign.endAt) throw new LaunchError('End dates are not available yet. Clear the end date.');
  const sender = data.senders.find((s) => s.id === campaign.senderId)!;
  if (!sender.providerId) throw new LaunchError('Connect a LinkedIn account before starting.');

  const steps: Record<string, unknown>[] = [];
  const texts: { position: number; body: string }[] = [];
  let hours = 0,
    acceptDays = 21;
  // Common steps, then each side. A side's waits start from its own first step.
  const tree = hasSides(campaign.steps);
  const order = tree
    ? ([undefined, 'new', 'connected'] as (Side | undefined)[]).flatMap((side) =>
        sideSteps(campaign.steps, side),
      )
    : campaign.steps;
  let side: Side | undefined;
  for (const step of order) {
    if (step.type === 'end') {
      if (tree) continue;
      break;
    }
    if (step.side !== side) {
      side = step.side;
      hours = 0;
    }
    if (step.type === 'wait') {
      hours += step.hours;
      continue;
    }
    if (step.type === 'acceptance') {
      acceptDays = Math.min(365, Math.max(1, Math.ceil(step.hours / 24)));
      if (step.noBranch === 'withdraw')
        throw new LaunchError('Withdrawing invitations automatically is not available yet.');
      continue;
    }
    if (!['visit', 'invite', 'message'].includes(step.type))
      throw new LaunchError(
        `"${stepLabels[step.type]}" cannot be sent live yet. Remove that step.`,
      );
    if (step.variants.some((v) => v.trim()))
      throw new LaunchError('A/B variants are not available live yet. Keep one text per step.');
    if (step.type === 'message' && step.condition === 'new')
      throw new LaunchError('"Only new conversations" is not available live yet.');
    const position = steps.length;
    steps.push({
      type: step.type,
      ...(step.side ? { side: step.side } : {}),
      delay_days: Math.min(365, Math.round(hours / 24)),
      // Never sent: every contact carries its own text for this position.
      body: step.type === 'message' ? 'Hi {{first_name|there}}' : '',
      invite_note: step.type === 'invite' ? '' : null,
    });
    if (step.type !== 'visit' && step.body.trim()) texts.push({ position, body: step.body });
    hours = 0;
  }
  if (!steps.some((s) => s.type === 'message'))
    throw new LaunchError('Add at least one message to the sequence.');

  const booking = campaignBooking(data, campaign);
  const people = new Map(data.people.map((p) => [p.id, p]));
  const contacts = data.enrollments
    .filter((e) => e.campaignId === campaign.id && e.state === 'queued')
    .flatMap((e) => {
      const person = people.get(e.personId);
      if (!person || blacklisted(data, person, campaign)) return [];
      const slug = publicId(person.linkedinUrl);
      if (!slug) return [];
      const overrides: Record<string, string> = {};
      for (const t of texts) {
        const rendered = renderVariables(t.body, person, sender, booking);
        if (rendered.missing.length)
          throw new LaunchError(
            `${person.firstName} ${person.lastName}: no value for ${rendered.missing[0]}. Add a fallback.`,
          );
        if (/\{\{|\}\}/.test(rendered.text))
          throw new LaunchError('A message has a broken variable.');
        overrides[String(t.position)] = rendered.text;
      }
      return [
        {
          linkedin_public_id: slug,
          first_name: person.firstName,
          last_name: person.lastName,
          company: person.company,
          title: person.title,
          radar_prospect_id: person.radarProspectId || '',
          step_overrides: overrides,
        },
      ];
    });
  if (!contacts.length) throw new LaunchError('Add at least one prospect.');
  return {
    account: sender.providerId,
    name: campaign.name,
    steps,
    contacts,
    settings: { accept_timeout_days: acceptDays },
    schedule: {
      timezone: campaign.timezone,
      days: campaign.workDays.map((d) => d || 7), // the engine counts Sunday as 7
      start: `${String(campaign.workStart).padStart(2, '0')}:00`,
      end: campaign.workEnd >= 24 ? '23:59' : `${String(campaign.workEnd).padStart(2, '0')}:00`,
      invites: Math.min(campaign.dailyCap, sender.limits.invite || 5),
      messages: sender.limits.message || 20,
    },
  };
}
