import { Plus } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { PlanCard } from '@/CareerPlans/components/PlanCard.tsx';
import { PlanCreate } from '@/CareerPlans/components/PlanCreate.tsx';
import { useCareerPlans } from '@/CareerPlans/hooks/useCareerPlans.ts';

export const Plans = () => {
  const model = useCareerPlans();
  const { plans, coach, change, working } = model;
  const canDiscuss =
    !!coach?.enabled &&
    !!coach.capabilities?.manageCareerPlans &&
    !!coach.capabilities.readApplications;
  return (
    <section className="thread-plans" aria-labelledby="thread-plans">
      <div className="thread-pref-tools">
        <h2 id="thread-plans">
          Career plans <span className="ui-count">{plans.length}</span>
        </h2>
        <Button size="sm" onClick={() => model.setCreating(true)}>
          <Plus /> Create a plan
        </Button>
      </div>
      {plans.length ? (
        plans.map((plan) => (
          <PlanCard
            key={plan.id}
            plan={plan}
            change={change}
            discuss={() => void model.discuss(plan).catch(() => {})}
            working={working}
            canDiscuss={canDiscuss}
          />
        ))
      ) : (
        <p className="thread-pref-summary">
          Choose a role, tag or set of jobs to look for recurring gaps with Career Coach.
        </p>
      )}
      {model.creating && (
        <PlanCreate change={change} close={() => model.setCreating(false)} working={working} />
      )}
    </section>
  );
};
