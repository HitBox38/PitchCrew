import { Suspense, useEffect, useState, type ReactNode } from 'react';
import type { UserInputRequest } from '@pitchcrew/core';
import { X } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { PanelLoadBoundary } from '@/LoadRecovery/index.tsx';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { JobActionFooter } from './JobActionFooter.tsx';
import { useDockFocus } from '../hooks/useDockFocus.ts';
import type { JobDock } from '../dock.ts';
import type { JobNextAction } from '../next-action.ts';
import type { CardDetailsModel } from '../types.ts';

// The form renders questions as Markdown; that renderer stays out of the eager job sheet's load.
const QuestionAnswerForm = retryableLazy(
  () => import('@/UserQuestions/components/QuestionAnswerForm.tsx'),
  'QuestionAnswerForm',
);

/**
 * A waiting agent's question is answered in place with the chat's own question form (its draft is
 * shared with the chat), so answering never leaves the job. Job chat stays one click away.
 */
export const QuestionDock = ({
  model,
  next,
  dock,
  question,
  children,
}: {
  model: CardDetailsModel;
  next: JobNextAction;
  dock: JobDock;
  question: UserInputRequest;
  children?: ReactNode;
}) => {
  const [open, setOpen] = useState(false);
  const { hide, answer } = useDockFocus(open);
  // A question is waiting, so fetch the form before Answer here is pressed.
  useEffect(() => {
    void QuestionAnswerForm.preload();
  }, []);
  // While answering, the form carries the question; the dock keeps only what happens next.
  const shown = open ? { ...dock, line: '', tone: undefined } : dock;
  return (
    <Collapsible open={open} onOpenChange={setOpen} className="job-dock-root">
      <JobActionFooter
        dock={shown}
        panel={
          <CollapsibleContent className="job-dock-panel">
            {/* Folds the form away; Cancel question in the form is what ends the wait. */}
            <CollapsibleTrigger
              render={
                <Button
                  ref={hide}
                  variant="ghost"
                  size="icon-sm"
                  className="job-dock-panel-close"
                  aria-label="Hide answer"
                />
              }
            >
              <X size={14} aria-hidden="true" />
            </CollapsibleTrigger>
            <PanelLoadBoundary subject="Answer form">
              <Suspense fallback={<output>Loading answer form…</output>}>
                <QuestionAnswerForm
                  question={question}
                  action={model.action}
                  working={model.working}
                  active={open}
                  onResolved={() => setOpen(false)}
                />
              </Suspense>
            </PanelLoadBoundary>
          </CollapsibleContent>
        }
      >
        {open ? (
          children
        ) : (
          <>
            {children}
            <Button variant="ghost" onClick={next.perform}>
              {next.label}
            </Button>
            <CollapsibleTrigger ref={answer} render={<Button />}>
              Answer here
            </CollapsibleTrigger>
          </>
        )}
      </JobActionFooter>
    </Collapsible>
  );
};
