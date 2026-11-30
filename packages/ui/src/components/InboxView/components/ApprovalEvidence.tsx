import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import type { ApprovalRequest } from '../types.ts';
import { useApprovalEvidence } from '../hooks/useApprovalEvidence.ts';
import { BrowserApprovalDetails } from './BrowserApprovalDetails.tsx';
import { PacketDetails } from './PacketDetails.tsx';

export const ApprovalEvidence = ({
  request,
  data,
}: {
  request: ApprovalRequest;
  data: Snapshot;
}) => {
  const { evidence, error, retry } = useApprovalEvidence(request);
  if (error)
    return (
      <div role="alert">
        <p>{error}</p>
        <Button variant="outline" onClick={retry}>
          Retry
        </Button>
      </div>
    );
  if (!evidence) return <output>Loading approval evidence…</output>;
  return evidence.request.kind === 'packet' ? (
    <PacketDetails
      approval={evidence.request.approval}
      data={data}
      artifactPages={evidence.artifactPages ?? data.artifactPages}
    />
  ) : (
    <BrowserApprovalDetails approval={evidence.request.approval} />
  );
};
