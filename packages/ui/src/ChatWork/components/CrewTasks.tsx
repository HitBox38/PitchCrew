import { WorkSection } from '@/ChatWork/components/WorkSection.tsx';
import { taskLabels } from '@/ChatWork/constants.ts';
import type { CrewTasksProps } from '@/ChatWork/types.ts';
import { MessageResponse } from '@/components/ai-elements/message/components/MessageResponse.tsx';
import { noRemoteImages } from '@/components/ai-elements/message/constants.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { timeAgo } from '@/lib/time.ts';
import { GitBranch } from 'lucide-react';
import { StatusBead } from '@/ClayInterface/components/StatusBead.tsx';
import { useTaskContents } from '../hooks/useTaskContents.ts';

export const CrewTasks = ({ tasks, data, name, onOpenCard, working, act }: CrewTasksProps) => {
  const { contents, loading, retry } = useTaskContents(tasks);
  return (
    <WorkSection className="chat-work-section">
      <div className="chat-work-heading">
        <div>
          <h3>
            Crew follow-ups
            {tasks.length ? (
              <span className="chat-count" data-tone="quiet">
                {tasks.length}
              </span>
            ) : null}
          </h3>
          <p>See what the crew has queued and completed.</p>
        </div>
        <GitBranch size={18} />
      </div>
      {loading ? <output>Loading saved follow-ups…</output> : null}
      {retry ? (
        <Button size="sm" variant="outline" onClick={retry}>
          Retry loading saved follow-ups
        </Button>
      ) : null}
      {tasks.length ? (
        <ol className="chat-task-list">
          {tasks.map((task) => {
            const job = data.cards.find((card) => card.id === task.cardId);
            const text = task.error || contents?.[task.id] || task.content;
            return (
              <li className={`chat-task ${task.status}`} key={task.id}>
                <span className="chat-task-marker" aria-hidden="true">
                  <StatusBead status={task.status} />
                </span>
                <div>
                  <header>
                    <strong>
                      {name(task.roleId)}
                      <span>{task.mode === 'chat' ? 'Conversation' : 'Job workflow'}</span>
                    </strong>
                    <span className="chat-task-status">
                      {task.status === 'waiting' &&
                      data.userInputs?.some((q) => q.runId === task.runId && q.status === 'pending')
                        ? 'Waiting for you'
                        : taskLabels[task.status]}
                    </span>
                  </header>
                  {text ? (
                    <MessageResponse mode="static" components={noRemoteImages}>
                      {text}
                    </MessageResponse>
                  ) : null}
                  <footer>
                    {job ? (
                      <Button
                        variant="ghost"
                        className="chat-job-link"
                        onClick={() => onOpenCard(job.id)}
                      >
                        {job.company} · {job.title}
                      </Button>
                    ) : (
                      <time dateTime={task.createdAt}>{timeAgo(task.createdAt)}</time>
                    )}
                    {task.status === 'running' && task.runId ? (
                      <Button
                        className="text-button"
                        disabled={working}
                        onClick={() => act(`/runs/${task.runId}/cancel`)}
                      >
                        Stop run
                      </Button>
                    ) : null}
                  </footer>
                </div>
              </li>
            );
          })}
        </ol>
      ) : (
        <div className="chat-work-empty">
          <GitBranch size={18} />
          <p>When an agent asks the crew to continue its work, the follow-up appears here.</p>
        </div>
      )}
    </WorkSection>
  );
};
