import type { Card } from '@pitchcrew/core';
import { ClipboardList, FileText } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { jobStep, snapshotStepFacts, type JobStep } from '@/lib/job-step.ts';
import { closedStateSet } from '@/board-stages.ts';
import { useThreadFrame } from '../context.ts';

// These links only reveal the corresponding tools. Job tools own all
// mutations, including brief confirmation, drafting and review of exact exports.
const steps: Record<JobStep, string> = {
  'prepare-brief': 'View brief options',
  'confirm-brief': 'Review brief',
  'answer-requirements': 'Review questions',
  'check-form': 'Review form',
  'evaluate-fit': 'View fit options',
  shortlist: 'Review fit',
  draft: 'View draft options',
  drafting: 'View draft',
  revise: 'Review changes',
  review: 'Review packet',
  export: 'Review export',
  approve: 'Review approval',
  apply: 'View application',
  outcome: 'View status',
};

export const JobLinks = ({ card }: { card: Card }) => {
  const {
    app: { data },
    current,
    inspect,
    section,
    browser,
  } = useThreadFrame();
  if (section || browser) return null;
  const step = closedStateSet.has(card.state)
    ? null
    : jobStep(card, snapshotStepFacts(card, data.approvals));
  const progress = current?.working || current?.queued;
  return (
    <>
      {step && (
        <Button
          variant="ghost"
          size="sm"
          className="tw-starter"
          onClick={() => inspect(!progress && step === 'outcome' ? 'activity' : 'application')}
        >
          <ClipboardList aria-hidden="true" /> {progress ? 'View application' : steps[step]}
        </Button>
      )}
      <Button variant="ghost" size="sm" className="tw-starter" onClick={() => inspect('job')}>
        <FileText aria-hidden="true" /> View posting
      </Button>
    </>
  );
};
