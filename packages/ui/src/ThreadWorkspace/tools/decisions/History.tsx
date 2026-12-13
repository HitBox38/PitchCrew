import { useNavigate, useSearch } from '@tanstack/react-router';
import { History as Clock } from 'lucide-react';
import { HistoryList } from '@/components/InboxView/components/HistoryList.tsx';
import { HistorySheet } from '@/components/InboxView/components/HistorySheet.tsx';
import { useInboxView } from '@/components/InboxView/hooks/useInboxView.ts';
import { ToolEmpty } from '../ToolEmpty.tsx';

type Props = Pick<Parameters<typeof useInboxView>[0], 'data' | 'action' | 'working' | 'onOpen'>;

export const History = (props: Props) => {
  const { entry } = useSearch({ from: '/inbox' });
  const navigate = useNavigate({ from: '/inbox' });
  const model = useInboxView({
    ...props,
    selected: entry,
    select: (key) =>
      void navigate({ search: { view: 'history', entry: key ?? undefined }, replace: !key }),
  });
  const request = model.selectedRequest;
  return model.total ? (
    <div className="decision-history" data-reading={request ? '' : undefined}>
      <HistoryList {...model} />
      {request ? <HistorySheet key={request.key} {...model} request={request} /> : null}
    </div>
  ) : (
    <ToolEmpty icon={Clock} title="No past decisions">
      <p>Past packet and browser decisions will appear here.</p>
    </ToolEmpty>
  );
};
