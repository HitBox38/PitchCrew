import { useRef, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import type { Conversation } from '@pitchcrew/core';
import { useThreadFrame } from '../context.ts';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { showReceipt } from '../draft/start.ts';

export const NextStep = () => {
  const { app, chat, current, card } = useThreadFrame();
  const [pending, setPending] = useState(false);
  const sending = useRef(false);
  const step = chat?.nextStep;
  if (!chat || !card || !step || chat.archived) return null;
  const row = current?.threads.find((item) => item.conversation.id === chat.id);
  if (
    row?.working ||
    row?.waiting ||
    row?.waitingForUser ||
    current?.asks.some((item) => item.threadId === chat.id)
  )
    return null;
  const name = (id: string) => app.data.roles.find((role) => role.id === id)?.name ?? id;
  const create = async () => {
    if (sending.current) return;
    sending.current = true;
    setPending(true);
    const here = app.router.state.location;
    try {
      let next: Conversation;
      try {
        next = (await app.action('/conversations/' + chat.id + '/next-step', 'POST', {
          messageId: step.messageId,
        })) as Conversation;
      } catch (error) {
        if (!(error instanceof ActionRefreshError)) return;
        next = error.result as Conversation;
        showReceipt(next);
      }
      if (app.router.state.location.href === here.href) await app.openChat(next.id);
    } finally {
      sending.current = false;
      setPending(false);
    }
  };
  return (
    <section className="tc-next" aria-label="Suggested next step">
      <small>
        {name(step.roleId)} suggests a thread with {step.participants.map(name).join(', ')}
      </small>
      <strong>{step.title}</strong>
      <p>{step.brief}</p>
      <div>
        <Button size="sm" disabled={app.working || pending} onClick={() => void create()}>
          {pending ? 'Starting…' : 'Create next step'} <ArrowRight size={14} />
        </Button>
        <small>
          Starts work in a new thread with Supervised browsing and moves this one to Settled.
        </small>
      </div>
    </section>
  );
};
