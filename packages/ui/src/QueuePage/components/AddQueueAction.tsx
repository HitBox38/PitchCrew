import { use } from 'react';
import { Plus } from 'lucide-react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { QueueActionContext, QueueActionScope } from './QueueActionScope.tsx';

type Props = { data: Snapshot; cardId?: string; label?: string };

export const AddQueueAction = (props: Props) => {
  const scope = use(QueueActionContext);
  return scope ? (
    <ActionTrigger {...props} scoped />
  ) : (
    <QueueActionScope data={props.data}>
      <ActionTrigger {...props} />
    </QueueActionScope>
  );
};
const ActionTrigger = ({
  data,
  cardId,
  scoped,
  label = 'Add action',
}: Props & { scoped?: boolean }) => {
  const open = use(QueueActionContext);
  const card = scoped && cardId ? data.cards.find((row) => row.id === cardId) : undefined;
  return (
    <Button
      className={cardId ? 'queue-add-inline' : undefined}
      variant={cardId ? 'ghost' : 'default'}
      size={cardId ? 'sm' : 'default'}
      onClick={() => open?.(cardId)}
      aria-label={card ? label + ' for ' + card.company + ' · ' + card.title : undefined}
      disabled={!data.cards.some((c) => !c.deletedAt && (!cardId || c.id === cardId))}
    >
      <Plus size={14} aria-hidden="true" /> {label}
    </Button>
  );
};
