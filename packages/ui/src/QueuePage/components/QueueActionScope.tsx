import { createContext, type ReactNode, useState, useCallback, useMemo } from 'react';
import { boardActionLabels } from '@pitchcrew/core/states';
import { type BoardAction, type Snapshot } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { Button } from '@pitchcrew/design-system/button';
import { FormSelect } from '@/FormSelect/index.tsx';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { Modal } from '@/components/Modal/index.tsx';

export const QueueActionContext = createContext<((job?: string) => void) | null>(null);

// A live queue can switch groups while the user edits its next action.
// Keep the form mounted independently of the entry that opened it.
export const QueueActionScope = ({ data, children }: { data: Snapshot; children: ReactNode }) => {
  const [entry, setEntry] = useState<{ job: string }>();
  const cards = useMemo(() => data.cards.filter((card) => !card.deletedAt), [data.cards]);
  const first = cards[0]?.id;
  const show = useCallback((job?: string) => setEntry({ job: job ?? first ?? '' }), [first]);
  const close = () => setEntry((current) => (current === entry ? undefined : current));
  return (
    <QueueActionContext value={show}>
      {children}
      {entry && <QueueActionDialog cards={cards} initial={entry.job} close={close} />}
    </QueueActionContext>
  );
};
const QueueActionDialog = ({
  cards,
  initial,
  close,
}: {
  cards: Snapshot['cards'];
  initial: string;
  close: () => void;
}) => {
  const [selected, setSelected] = useState(initial);
  const [kind, setKind] = useState<BoardAction>('draft');
  const [error, setError] = useState('');
  const action = useWorkspaceStore((s) => s.action);
  const working = useWorkspaceStore((s) => s.working);
  const available = cards.some((c) => c.id === selected);

  const add = async () => {
    setError('');
    try {
      await action(
        '/queue/actions',
        'POST',
        { cardId: selected, action: kind, repeat: true },
        'Action queued',
      );
      close();
    } catch (e) {
      if (e instanceof ActionRefreshError) {
        useWorkspaceStore
          .getState()
          .setToast('Action queued. Reconnect to refresh the queue.', 'error');
        close();
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not add action.');
    }
  };

  return (
    <Modal title="Add queued action" onClose={close}>
      <div className="ui-field-group">
        <FormSelect
          label="Job"
          value={available ? selected : ''}
          onValueChange={setSelected}
          options={cards.map((c) => ({ value: c.id, label: `${c.company}: ${c.title}` }))}
        />
        <FormSelect
          label="Action"
          value={kind}
          onValueChange={(v) => setKind(v as BoardAction)}
          options={Object.entries(boardActionLabels).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        {error || !available ? (
          <p role="alert" className="form-error">
            {available ? error : 'This job is no longer available.'}
          </p>
        ) : null}
        <div className="queue-add-footer">
          <p>Joins this job’s queue and starts when its prerequisites are ready.</p>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button disabled={working || !available} onClick={() => void add()}>
            Add to queue
          </Button>
        </div>
      </div>
    </Modal>
  );
};
