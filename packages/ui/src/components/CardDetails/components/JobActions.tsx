import type { JobActionsProps } from '../types.ts';
import { JobActionFooter } from './JobActionFooter.tsx';
import { OutcomeChoices } from './OutcomeChoices.tsx';
import { jobNextAction } from '../next-action.ts';
import { jobDock, pendingQuestion } from '../dock.ts';
import { QuestionDock } from './QuestionDock.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { LoaderCircle } from 'lucide-react';
import { Fragment, useId } from 'react';

/** The dock's buttons come from the same decision as its sentence: one glaze at most. */
export const JobActions = (model: JobActionsProps) => {
  const next = jobNextAction(model);
  const dock = jobDock(model, next);
  const spinning = !!model.work.pending || (model.work.starting && model.work.spinning);
  const { question } = next.kind === 'waiting' ? pendingQuestion(model) : {};
  const hintId = useId();
  const alternates = next.alternates?.map((alternate, index) => {
    const pending = alternate.acts ? model.work.pending : undefined;
    // A disabled alternate shows why beside it (such as the brief still loading), as menus do.
    const why = alternate.disabled && alternate.hint ? `${hintId}-${index}` : undefined;
    return (
      <Fragment key={alternate.label}>
        {why ? (
          <span id={why} className="self-center text-xs text-muted-foreground">
            {alternate.hint}
          </span>
        ) : null}
        <Button
          aria-describedby={why}
          variant={alternate.quiet ? 'ghost' : 'outline'}
          aria-busy={pending ? true : undefined}
          disabled={
            alternate.quiet && !alternate.acts
              ? alternate.disabled
              : model.busy || model.working || alternate.disabled
          }
          onClick={alternate.perform}
        >
          {pending?.label ?? alternate.label}
        </Button>
      </Fragment>
    );
  });
  if (question)
    return (
      <QuestionDock model={model} next={next} dock={dock} question={question}>
        {alternates}
      </QuestionDock>
    );
  return (
    <JobActionFooter dock={dock} spinning={spinning}>
      {alternates}
      {next.choices ? (
        <OutcomeChoices
          label={next.label}
          choices={next.choices}
          disabled={model.working || Boolean(model.run)}
        />
      ) : (
        <Button
          variant={next.quiet ? 'ghost' : next.secondary ? 'outline' : 'default'}
          aria-busy={spinning}
          disabled={model.working || next.disabled}
          onClick={next.perform}
        >
          {spinning ? (
            <LoaderCircle
              size={14}
              className="spin motion-reduce:animate-none"
              aria-hidden="true"
            />
          ) : null}
          {next.label}
        </Button>
      )}
    </JobActionFooter>
  );
};
