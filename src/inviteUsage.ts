/** Invitations sent against what the LinkedIn profile allows. Shape matches campaign_invite_usage(). */
export type LinkedInPlan = 'sales_navigator' | 'premium' | 'free';
export type InviteUsage = {
  id: string;
  label: string;
  account: string;
  /** Campaign's own daily limit, chosen by the user. */
  limit: number;
  working_days: number;
  timezone: string;
  today: number;
  week: number;
  month: number;
  /** The last 30 days, oldest first. Missing until the database reports it. */
  days?: { d: string; n: number }[];
  hold_until: string | null;
  refused_at: string | null;
  plan: string | null;
  sales_navigator: boolean;
};
export type Period = 'today' | 'week' | 'month';

export const PLAN_LABEL: Record<LinkedInPlan, string> = {
  sales_navigator: 'Sales Navigator or Recruiter',
  premium: 'Premium',
  free: 'Free',
};
/** Estimates: LinkedIn publishes no figures. Weekly and daily ones are the usual observed ceilings
 * (PhantomBuster and Unipile, read 2027-01-01); LinkedIn has no known monthly limit, so a month is four weeks. */
const week = (day: number, week: number) => ({ today: day, week, month: week * 4 });
export const MAXIMUM: Record<LinkedInPlan, Record<Period, number>> = {
  sales_navigator: week(40, 200),
  premium: week(20, 100),
  free: week(20, 100),
};

/** What the user chose, else what Campaign has seen, else null. */
export function planOf(u: InviteUsage, chosen?: string): LinkedInPlan | null {
  const plan = chosen || u.plan;
  if (plan && Object.hasOwn(PLAN_LABEL, plan)) return plan as LinkedInPlan;
  return u.sales_navigator ? 'sales_navigator' : null;
}
/** An unknown subscription gets the lower figures. */
export const maximum = (plan: LinkedInPlan | null) => MAXIMUM[plan || 'free'];

export function share(used: number, max: number): string {
  const p = (used / max) * 100;
  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}
export const PERIODS: { key: Period; label: string }[] = [
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'Last 7 days' },
  { key: 'month', label: 'Last 30 days' },
];

/** What the user's own daily limit makes possible, never above LinkedIn's estimate. */
export function settingLine(u: InviteUsage, plan: LinkedInPlan | null): string {
  const max = maximum(plan);
  if (u.limit > max.today)
    return `Your daily limit is ${u.limit}, above the estimated maximum of ${max.today} a day.`;
  const weekly = Math.min(u.limit * u.working_days, max.week);
  return `Your daily limit is ${u.limit}, so Campaign sends at most ${weekly} a week (${share(weekly, max.week)} of the maximum).`;
}
