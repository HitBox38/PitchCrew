import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@pitchcrew/core';
import { Check, Copy, CornerUpLeft } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { copyText } from '@/lib/clipboard.ts';
import { MessageTimestamp } from './MessageTimestamp.tsx';

const selectionInside = (target: HTMLElement) => {
  const container = target.closest('[data-chat-message-id]');
  const selection = window.getSelection();
  if (!container || !selection || selection.isCollapsed) return '';
  const { anchorNode, focusNode } = selection;
  if (!anchorNode || !focusNode) return '';
  return container.contains(anchorNode) && container.contains(focusNode)
    ? selection.toString().trim()
    : '';
};

export const ReplyActions = ({
  message,
  senderName,
  readOnly,
  onReply,
}: {
  message: ChatMessage;
  senderName: string;
  readOnly?: boolean;
  onReply?: (message: ChatMessage, selectionText?: string) => void;
}) => {
  const [copied, setCopied] = useState(false);
  const selectedRef = useRef('');
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <div className="chat-reply-actions">
      <Button
        variant="ghost"
        size="sm"
        className="chat-copy-reply"
        onClick={async () => {
          if (await copyText(message.content, 'Reply copied')) setCopied(true);
        }}
        aria-label="Copy reply"
      >
        <span data-slot="icon-swap" data-swapped={copied || undefined} aria-hidden="true">
          <Copy size={13} />
          <Check size={13} />
        </span>
        {copied ? 'Copied' : 'Copy'}
      </Button>
      {!readOnly && onReply ? (
        <Button
          variant="ghost"
          size="sm"
          className="chat-copy-reply"
          aria-label={`Reply to ${senderName}`}
          onPointerDown={(event) => {
            selectedRef.current = selectionInside(event.currentTarget);
          }}
          onClick={(event) => {
            const excerpt = selectedRef.current || selectionInside(event.currentTarget);
            selectedRef.current = '';
            onReply(message, excerpt || undefined);
          }}
        >
          <CornerUpLeft size={13} aria-hidden="true" /> Reply
        </Button>
      ) : null}
      {/* On the shared clock: a memoized entry would otherwise keep showing "Just now". */}
      <MessageTimestamp createdAt={message.createdAt} />
    </div>
  );
};
