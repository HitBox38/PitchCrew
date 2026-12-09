import type { ChatMessage, Conversation, Snapshot } from '@pitchcrew/core';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { runModel } from '@/ChatTurn/helpers.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { ArrowRight } from 'lucide-react';
import { requestOf, runOf } from '../transcript-entry.ts';
import { nameList } from '../composer-status.ts';
import { MessageTimestamp } from './MessageTimestamp.tsx';

export const TranscriptMessageMeta = ({
  message,
  data,
  name,
  thread,
  continued,
  timestamp,
  fromAgent,
  participants,
  conversation,
}: {
  message: ChatMessage;
  data: Snapshot;
  name: (id: string) => string;
  thread: string;
  continued?: boolean;
  timestamp?: string;
  fromAgent: boolean;
  participants?: string[];
  conversation?: Conversation;
}) => {
  const roster = participants ?? conversation?.participants ?? [];
  const participantCount = roster.length;
  const targets = requestOf(data, message)?.deliveries.map(({ roleId }) => roleId) ?? [];
  const addressed = message.to !== 'crew' && !(fromAgent && message.to === 'user');
  const route =
    targets.length && (participantCount > 1 || message.to === 'crew')
      ? roster.length > 1 &&
        roster.length === targets.length &&
        roster.every((id) => targets.includes(id))
        ? 'Everyone'
        : nameList(targets.map(name))
      : (participantCount > 1 || thread === 'crew') && addressed
        ? name(message.to)
        : '';
  const isLead =
    fromAgent && !continued && participantCount > 1 && message.from === conversation?.leadId;
  const run = fromAgent && !continued && message.runId ? runOf(data, message) : undefined;
  const models = useWorkspaceStore((state) =>
    run ? state.data?.runtimes.find((item) => item.id === run.runtime)?.models : undefined,
  );
  const modelLabel = run ? runModel(run, models) : '';
  return (
    <div
      className={`chat-message-meta flex items-center gap-2 text-detail text-muted-foreground${continued ? ' sr-only' : ''}`}
    >
      {fromAgent ? <RoleAvatar agentRole={message.from} size="small" /> : null}
      <strong>{name(message.from)}</strong>
      {isLead ? <span className="chat-lead-tag">Lead</span> : null}
      {route ? (
        <span className="chat-route">
          <ArrowRight size={12} aria-hidden="true" /> {route}
        </span>
      ) : null}
      {modelLabel ? (
        <span className="chat-message-model" title={modelLabel}>
          {modelLabel}
        </span>
      ) : null}
      {!fromAgent ? <MessageTimestamp createdAt={message.createdAt} timestamp={timestamp} /> : null}
    </div>
  );
};
