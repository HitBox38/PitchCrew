import { createPortal } from 'react-dom';
import type { JobActionsProps } from '../types.ts';
import { JobActionFooter } from './JobActionFooter.tsx';
import { OutcomeChoices } from './OutcomeChoices.tsx';
import { jobNextAction } from '../next-action.ts';
import { jobDock, pendingQuestion } from '../dock.ts';
import { QuestionDock } from './QuestionDock.tsx';
import { Fragment, useId } from 'react';
import { PendingButton } from './PendingButton.tsx';
import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';

/** The dock's buttons come from the same decision as its sentence: one glaze at most. */
export const JobActions = (
  model: JobActionsProps & { answerInChat?: boolean; stageSlot?: HTMLElement | null },
) => {
  const next = jobNextAction(model);
  const dock = jobDock(model, next);
  const { question } = next.kind === 'waiting' ? pendingQuestion(model) : {};
  const hintId = useId();
  // Outcome choices are alternatives: one in flight holds the others.
  const moving = useJobRequestPending((path) => path === `/cards/${model.card.id}/move`);
  const alternates = next.alternates?.map((alternate, index) => {
    // A disabled alternate shows why beside it (such as the brief still loading), as menus do.
    const why = alternate.disabled && alternate.hint ? `${hintId}-${index}` : undefined;
    const button = (
      <Fragment key={alternate.label}>
        {why ? (
          <span id={why} className="self-center text-xs text-muted-foreground">
            {alternate.hint}
          </span>
        ) : null}
        <PendingButton
          aria-describedby={why}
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
      </Fragment>
    );
    return alternate.intent === 'shortlist' && model.stageSlot
      ? createPortal(button, model.stageSlot, alternate.intent)
      : button;
  });
  if (question && !model.answerInChat)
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
