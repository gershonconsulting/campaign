import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { PLANS_PAGE, planText, type Plan } from './billing';
import { myPlan } from './store';
import { Badge, Panel } from './ui';

/** Settings > General: free or paid. Hidden when the plan cannot be read. */
export default function PlanPanel() {
  const [plan, setPlan] = useState<Plan | null>(null);
  useEffect(() => {
    myPlan()
      .then(setPlan)
      .catch(() => {});
  }, []);
  if (!plan) return null;
  return (
    <Panel title="Your plan">
      <p>
        <Badge tone={plan.plan === 'paid' ? 'connected' : 'draft'}>
          {plan.plan === 'paid' ? 'Paid' : 'Free'}
        </Badge>{' '}
        {planText(plan)}
      </p>
      {plan.admin && (
        <a href={PLANS_PAGE} target="_blank" rel="noreferrer">
          Plans and payments of every user <ExternalLink size={12} />
        </a>
      )}
    </Panel>
  );
}
