import { DocumentStyleControl } from '@/DocumentStyles/index.tsx';
import { shortenResumePrompt, styleWriter } from '@/DocumentStyles/shorten.ts';
import { cardLifecycle } from '@pitchcrew/core/lifecycles';
import { offerComposerDraft } from '../composer-state.ts';
import type { useChatView } from '../hooks/useChatView.ts';

export const ChatDocumentStyles = ({
  controller,
}: {
  controller: ReturnType<typeof useChatView>;
}) => {
  const job = controller.attached;
  const offer = job?.documentStyleOffer;
  if (
    controller.pane !== 'conversation' ||
    controller.readOnly ||
    !job?.packet ||
    !offer ||
    job.documentStyle ||
    !cardLifecycle.is('preparing', job.state) ||
    job.state === 'awaiting_approval'
  )
    return null;
  if (
    offer.threadId
      ? offer.threadId !== controller.thread
      : controller.conversation?.kind !== 'application'
  )
    return null;
  const writer = styleWriter(job, controller.data.roles);
  const shorten =
    writer && controller.participants.includes(writer.id)
      ? () => {
          offerComposerDraft(controller.thread, shortenResumePrompt);
          controller.setRecipient(writer.id);
          controller.writeMessage();
        }
      : undefined;
  const word =
    job.state === 'agreed'
      ? () => {
          void controller
            .action(
              `/cards/${job.id}/approval`,
              'POST',
              { formats: ['docx'], layout: 'formatted' },
              'Word documents requested for approval',
            )
            .catch(() => {});
        }
      : undefined;
  return (
    <div className="px-4">
      <DocumentStyleControl
        card={job}
        action={controller.action}
        writer={writer?.name}
        offer
        busy={controller.working || controller.running.length > 0}
        onShorten={shorten}
        onWord={word}
      />
    </div>
  );
};
