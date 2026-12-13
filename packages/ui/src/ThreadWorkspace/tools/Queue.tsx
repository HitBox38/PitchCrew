import { useMemo } from 'react';
import { BadgeAlert, ListOrdered, ListTodo, Pause, Timer } from 'lucide-react';
import { QueueActions } from './QueueActions.tsx';
import { QueueList } from '@/QueuePage/components/QueueList.tsx';
import { QueueLine } from './QueueLine.tsx';
import { BlockedQueue } from './BlockedQueue.tsx';
import { liveNote, queueNote } from './queue-notes.ts';
import { QueueCapacity } from '@/QueuePage/components/QueueCapacity.tsx';
import { QueueSlotSummary } from '@/QueuePage/components/QueueSlotSummary.tsx';
import { threadQueues } from '../queue-state.ts';
import { useThreadFrame } from '../context.ts';
import { queueMove } from '@/QueuePage/helpers.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { ToolEmpty } from './ToolEmpty.tsx';
import { QueueGroup as Group } from './QueueGroup.tsx';
import './queue.css';

export const Queue = () => {
  const {
    app: { data, attention },
  } = useThreadFrame();
  const action = useWorkspaceStore((state) => state.action);
  const groups = useMemo(() => threadQueues(data, attention), [data, attention]);
  const { queue } = data;
  const { needsYou, working, upNext, paused, approvals } = groups;
  const blocked = needsYou.length + approvals.length;
  const entries = upNext.map((entry) => ({ ...entry, id: entry.queue.id }));
  return (
    <div className="tw-tool-scroll">
      <QueueActions data={data}>
        <div className="tw-tool-column">
          {queue ? (
            <div className="tw-tool-line">
              <QueueCapacity queue={queue} />
              <span className="quiet">
                {groups.activeAgents} active {groups.activeAgents === 1 ? 'agent' : 'agents'}
              </span>
              <QueueSlotSummary queue={queue} />
            </div>
          ) : null}
          <Group title="Up next" count={upNext.length} icon={ListOrdered}>
            <QueueList
              items={entries}
              group="queues"
              label="Workspace waiting order"
              movable={(item) => item.place !== 'checking'}
              labelOf={(item) => item.queue.title}
              commit={queueMove(action)}
              render={(entry, handle, moves) => (
                <QueueLine
                  queue={entry.queue}
                  {...{ data, handle, moves }}
                  note={queueNote(entry.queue, data, entry.place)}
                />
              )}
            />
          </Group>
          <Group title="Blocked queues" count={blocked} icon={BadgeAlert}>
            {approvals.map((entry) => (
              <QueueLine
                key={entry.queue.id}
                {...{ data, queue: entry.queue, live: entry }}
                note={
                  entry.queue.paused
                    ? 'Awaiting approval · Holding a slot · Will pause'
                    : 'Awaiting approval · Holding a slot'
                }
                requests={entry.approvals}
              />
            ))}
            {needsYou.map((entry) => (
              <BlockedQueue key={entry.queue.id} entry={entry} data={data} attention={attention} />
            ))}
          </Group>
          <Group title="Working" count={working.length} icon={Timer}>
            {working.map((entry) => (
              <QueueLine
                key={entry.queue.id}
                {...{ data, queue: entry.queue, live: entry }}
                note={liveNote(entry, data)}
              />
            ))}
          </Group>
          <Group title="Paused" count={paused.length} icon={Pause}>
            {paused.map((item) => (
              <QueueLine key={item.id} queue={item} data={data} note={queueNote(item, data)} />
            ))}
          </Group>
          {!queue?.queues.length ? (
            <ToolEmpty icon={ListTodo} title="No job or conversation in the queue">
              <p>Add a job action or send a message to start work.</p>
            </ToolEmpty>
          ) : null}
        </div>
      </QueueActions>
    </div>
  );
};
