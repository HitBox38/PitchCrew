import { useJobRequestPending } from '@/hooks/useJobRequestPending.ts';
import { PendingButton } from './PendingButton.tsx';
import type { JobOverviewProps } from '../types.ts';

/** Records the user's own verification of one attempt; it never retries the submission. */
export const ReceiptResolution = ({
  id,
  confirmed,
  act,
  working,
}: Pick<JobOverviewProps, 'act' | 'working'> & { id: string; confirmed: boolean }) => {
  // Both verifications of one attempt resolve it, so each waits while either is in flight.
  const resolving = useJobRequestPending((path) => path === `/submissions/${id}/resolve`);
  return (
    <PendingButton
      className="h-auto min-h-9.5 py-2 whitespace-normal"
      variant="outline"
      disabled={working || resolving}
      perform={() =>
        act(
          `/submissions/${id}/resolve`,
          confirmed
            ? { confirmed, reason: 'User verified captured website submission confirmation' }
            : {
                confirmed,
                reason: 'User verified no submission occurred; browser actions may resume',
              },
          confirmed ? 'Submission verified' : 'Outcome resolved; submission may be attempted again',
        )
      }
    >
      {confirmed ? 'I verified submission' : 'I verified it was not submitted'}
    </PendingButton>
  );
};
