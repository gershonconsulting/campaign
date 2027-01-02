/** One colour scale for every target and maximum (Olivier, 2027-01-01: "red not good, orange almost
 * ok, green ok"). Green from the target, orange from half of it, red under that. The colours are
 * --good, --near and --bad in style.css. */
export type Tone = 'good' | 'near' | 'bad' | 'none';
/** Percent. Accepted invitations, replies per message, and how much of LinkedIn's room is used. */
export const TARGET = { accepted: 30, replied: 10, room: 80 } as const;
/** Fewer sends than this say nothing yet, so they get no colour. */
export const ENOUGH_SENT = 20;
export const TONE_LABEL: Record<Tone, string> = {
  good: 'On target',
  near: 'Almost there',
  bad: 'Below target',
  none: 'Too early to tell',
};

export const toneOf = (percent: number, target: number): Tone =>
  percent >= target ? 'good' : percent >= target / 2 ? 'near' : 'bad';
export const rateTone = (part: number, whole: number, target: number): Tone =>
  whole < ENOUGH_SENT ? 'none' : toneOf((part / whole) * 100, target);
/** Room used on LinkedIn: unused room is red, and so is going over the maximum. */
export const roomTone = (used: number, max: number): Tone =>
  used > max ? 'bad' : toneOf((used / max) * 100, TARGET.room);
