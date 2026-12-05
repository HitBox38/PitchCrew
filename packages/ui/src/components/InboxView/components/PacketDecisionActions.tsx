import { Button } from '@pitchcrew/design-system/button';
import type { PacketApprovalActionsProps } from '../types.ts';
import type { useSubmissionActions } from '../hooks/useSubmissionActions.ts';
import { packetActionFlags } from '../submission.ts';
import { ManualPacketSubmission } from './ManualPacketSubmission.tsx';
import { PendingPacketDecision } from './PendingPacketDecision.tsx';
import { PacketMoreActions } from './PacketMoreActions.tsx';

export type PacketActionProps = PacketApprovalActionsProps & {
  model: ReturnType<typeof useSubmissionActions>;
  current: boolean;
  uncertain: boolean;
  disabled: boolean;
};

/** One glazed next step for where the packet stands, a clay alternative and the rest in More. */
export const PacketDecisionActions = (props: PacketActionProps) => {
  const { approval, card, onOpen, current, uncertain, disabled, model } = props;
  const flags = packetActionFlags(approval, current, uncertain);
  return (
    <div className="decide-actions">
      <PendingPacketDecision {...props} />
      {flags.chooseMethod ? (
        <>
          <Button disabled={disabled} onClick={() => model.setChooser(true)}>
            Let an agent prepare
          </Button>
          <Button variant="outline" disabled={disabled} onClick={() => void model.start('manual')}>
            Export to apply myself
          </Button>
        </>
      ) : null}
      {flags.continueThread ? (
        <Button onClick={model.continueApplication}>Continue application</Button>
      ) : null}
      {flags.manual ? <ManualPacketSubmission {...props} /> : null}
      {/* After choosing Export to apply myself, handing over to an agent stays available as the clay option. */}
      {flags.agentHandoff ? (
        <Button variant="outline" disabled={disabled} onClick={() => model.setChooser(true)}>
          Let an agent prepare
        </Button>
      ) : null}
      {flags.active ? (
        <PacketMoreActions {...props} />
      ) : (
        <Button variant="outline" onClick={() => onOpen(card.id)}>
          Open job
        </Button>
      )}
    </div>
  );
};
