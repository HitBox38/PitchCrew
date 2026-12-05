import type { ChatMessage } from '@pitchcrew/core';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { ArrowRight } from 'lucide-react';
import { MessageTimestamp } from './MessageTimestamp.tsx';

export const TranscriptMessageMeta = ({
  message,
  name,
  thread,
  continued,
  timestamp,
  fromAgent,
}: {
  message: ChatMessage;
  name: (id: string) => string;
  thread: string;
  continued?: boolean;
  timestamp?: string;
  fromAgent: boolean;
}) => {
  const showRoute = thread === 'crew' && message.to !== 'crew';
  return (
    <div
      className={`chat-message-meta flex items-center gap-2 text-detail text-muted-foreground${continued ? ' sr-only' : ''}`}
    >
      {fromAgent ? <RoleAvatar agentRole={message.from} size="small" /> : null}
      <strong>{name(message.from)}</strong>
      {showRoute ? (
        <span className="chat-route inline-flex items-center gap-1.25 text-detail text-muted-foreground">
          <ArrowRight size={12} /> {name(message.to)}
        </span>
      ) : null}
      {!fromAgent ? <MessageTimestamp createdAt={message.createdAt} timestamp={timestamp} /> : null}
    </div>
  );
};
