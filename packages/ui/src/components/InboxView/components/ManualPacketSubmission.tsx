import { Button } from '@pitchcrew/design-system/button';
import { ExternalLink } from 'lucide-react';
import type { PacketActionProps } from './PacketDecisionActions.tsx';

/**
 * Applying comes first; recording is the secondary step for after the user applied, so one click
 * never records a submission that was not made.
 */
export const ManualPacketSubmission = ({
  approval,
  card,
  action,
  disabled,
  model,
}: PacketActionProps) => (
  <>
    {card.url ? (
      <Button
        nativeButton={false}
        render={
          <a aria-label="Open application page" href={card.url} target="_blank" rel="noreferrer" />
        }
      >
        <ExternalLink size={15} />
        Open application page
      </Button>
    ) : (
      <p className="decide-footer-note">Add the employer application link in job details.</p>
    )}
    <Button
      variant="outline"
      disabled={disabled}
      onClick={() =>
        void model.perform(() =>
          action(
            `/approvals/${approval.id}/complete`,
            'POST',
            { state: 'submitted' },
            'Recorded your manual submission',
          ),
        )
      }
    >
      I’ve submitted
    </Button>
  </>
);
