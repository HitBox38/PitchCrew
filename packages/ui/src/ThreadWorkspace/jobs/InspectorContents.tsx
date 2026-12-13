import { useState, type RefObject } from 'react';
import { dockRecordsOutcome } from '@/components/CardDetails/helpers.ts';
import { JobActions } from '@/components/CardDetails/components/JobActions.tsx';
import { InspectorTabs } from './InspectorTabs.tsx';
import { X, Pencil, FolderOpen, ExternalLink } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { JobAgents } from '@/components/CardDetails/components/JobAgents.tsx';
import type { CardDetailsModel } from '@/components/CardDetails/types.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';

export const InspectorContents = ({
  model,
  close,
}: {
  model: CardDetailsModel;
  close: RefObject<HTMLButtonElement | null>;
}) => {
  const [stageSlot, setStageSlot] = useState<HTMLDivElement | null>(null);
  const { card, editBlocker, setEditing, packetFolder, agents, openChat } = model;
  // Activity omits the outcomes and captured-receipt controls that the footer owns.
  // Keep them next to the history, without showing brief or drafting actions there.
  const uncertain = card.submissionAttempts?.findLast((attempt) => attempt.status === 'uncertain');
  const showActions =
    model.tab !== 'activity' ||
    !!model.run ||
    (uncertain ? !!uncertain.confirmation : dockRecordsOutcome(card.state));
  return (
    <>
      <div className="tw-inspector-heading">
        <h2>Job tools</h2>
        <div className="tw-shortlist" ref={setStageSlot} />
        <ThreadIcon
          icon={Pencil}
          label={editBlocker || 'Edit job'}
          disabled={!!editBlocker}
          onClick={() => setEditing(true)}
        />
        {card.url && (
          <Button
            nativeButton={false}
            render={
              <a aria-label="Open job posting" href={card.url} target="_blank" rel="noreferrer" />
            }
            variant="ghost"
            size="icon-sm"
          >
            <ExternalLink />
          </Button>
        )}
        {packetFolder.available && (
          <ThreadIcon
            icon={FolderOpen}
            label="Open packet folder"
            disabled={packetFolder.opening}
            onClick={packetFolder.open}
          />
        )}
        <Button
          id="tw-close-job"
          ref={close}
          variant="ghost"
          size="icon-sm"
          aria-label="Close job tools"
          onClick={model.onClose}
        >
          <X />
        </Button>
      </div>
      {agents.length > 0 && (
        <div className="tw-inspector-meta">
          <JobAgents agents={agents} openChat={openChat} />
        </div>
      )}
      {model.sourceError && (
        <p role="alert">
          {model.sourceError} <Button onClick={model.retrySource}>Retry</Button>
        </p>
      )}
      <InspectorTabs model={model} />
      {showActions && <JobActions {...model} answerInChat stageSlot={stageSlot} />}
    </>
  );
};
