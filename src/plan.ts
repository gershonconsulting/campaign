/** The signed-in person's plan. Shape matches campaign_my_plan(). A plan never blocks anything. */
export type Plan = {
  plan: 'free' | 'paid';
  renews: string | null;
  ends: string | null;
  /** Shows the link only: Radar checks again who may open the page. */
  admin: boolean;
};
export const PLANS_PAGE = 'https://radar.gershon.ai/admin-billing';

const day = (v: string) =>
  new Date(v).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

export function planText(p: Plan): string {
  if (p.plan === 'free') return 'Every feature is included. There is nothing to pay.';
  if (p.ends) return `Paid until ${day(p.ends)}, then free.`;
  return `$200 a month.${p.renews ? ` Renews on ${day(p.renews)}.` : ''}`;
}
