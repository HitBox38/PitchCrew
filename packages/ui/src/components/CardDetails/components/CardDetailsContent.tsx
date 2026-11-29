import { Suspense } from 'react';
import { EditOpportunity } from '@/App/constants.ts';
import { Button } from '@pitchcrew/design-system/button';
import { DiscardChanges } from '@/components/DiscardChanges/index.tsx';
import { useCardDetails } from '../hooks/useCardDetails.ts';
import type { CardDetailsProps, PacketFolder } from '../types.ts';
import { JobSheet } from './JobSheet.tsx';
import { JobSummary } from './JobSummary.tsx';
import { JobTabs } from './JobTabs.tsx';
import { JobActions } from './JobActions.tsx';

export const CardDetailsContent = (
  props: CardDetailsProps & {
    sourceCurrent: boolean;
    sourceError: string;
    retrySource: () => void;
    packetFolder: PacketFolder;
  },
) => {
  const model = useCardDetails(props, props.sourceCurrent);
  return (
    <JobSheet onClose={model.onClose} comparing={model.comparing}>
      <div className="job-details-reading">
        <JobSummary {...model} packetFolder={props.packetFolder} />
        {props.sourceError ? (
          <div role="alert" className="detail-source-error">
            <p>{props.sourceError}</p>
            <Button onClick={props.retrySource}>Retry</Button>
          </div>
        ) : null}
        <JobTabs {...model} />
      </div>
      <JobActions {...model} />
      <DiscardChanges guard={model.guard} />
      {model.editingCard ? (
        <Suspense fallback={<output>Loading job editor…</output>}>
          <EditOpportunity
            card={model.editingCard}
            data={props.data}
            action={props.action}
            working={props.working}
            saveBlocker={model.editBlocker}
            onClose={() => model.setEditing(false)}
          />
        </Suspense>
      ) : null}
    </JobSheet>
  );
};
