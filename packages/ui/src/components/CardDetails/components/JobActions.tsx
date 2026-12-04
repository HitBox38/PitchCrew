import type { JobActionsProps } from '../types.ts';
import { JobActionFooter } from './JobActionFooter.tsx';
import { OutcomeChoices } from './OutcomeChoices.tsx';
import { jobNextAction } from '../next-action.ts';
import { jobDock, pendingQuestion } from '../dock.ts';
import { QuestionDock } from './QuestionDock.tsx';
import { PendingButton } from './PendingButton.tsx';
import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';

/** The dock's buttons come from the same decision as its sentence: one glaze at most. */
export const JobActions = (model: JobActionsProps) => {
  const next = jobNextAction(model);
  const dock = jobDock(model, next);
  const { question } = next.kind === 'waiting' ? pendingQuestion(model) : {};
  // Outcome choices are alternatives: one in flight holds the others.
  const moving = useJobRequestPending((path) => path === `/cards/${model.card.id}/move`);
  const alternates = next.alternates?.map((alternate) => (
    <PendingButton
      key={alternate.label}
      variant={alternate.quiet ? 'ghost' : 'outline'}
      disabled={
        alternate.quiet && !alternate.acts
          ? alternate.disabled
          : model.busy || model.working || alternate.disabled
      }
      perform={alternate.perform}
    >
      {alternate.label}
    </PendingButton>
  ));
  if (question)
    return (
      <QuestionDock model={model} next={next} dock={dock} question={question}>
        {alternates}
      </QuestionDock>
    );
  return (
    <JobActionFooter dock={dock} spinning={model.work.preparing}>
      {alternates}
      {next.choices ? (
        <OutcomeChoices
          label={next.label}
          choices={next.choices}
          disabled={model.working || Boolean(model.run) || moving}
        />
      ) : (
        <PendingButton
          key={next.key ?? next.label}
          variant={next.quiet ? 'ghost' : next.secondary ? 'outline' : 'default'}
          disabled={model.working || next.disabled}
          perform={next.perform}
        >
          {next.label}
        </PendingButton>
      )}
    </JobActionFooter>
  );
};
