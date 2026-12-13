import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { useThreadFrame } from './context.ts';
import { Button } from '@pitchcrew/design-system/button';
import { isChatThread } from '@/navigation.ts';

const Chat = retryableLazy(() => import('./chat/index.tsx'), 'ThreadChat');
const Settings = retryableLazy(() => import('./settings/index.tsx'), 'ThreadSettings');
const Tools = retryableLazy(() => import('./tools/index.tsx'), 'ThreadTools');
const Draft = retryableLazy(() => import('./draft/index.tsx'), 'ThreadDraft');

export const ThreadRoute = () => {
  const { settings, app, chat, thread, card, job, draft, run, agent, create } = useThreadFrame();
  if (settings) return <Settings />;
  if (app.view === 'chat') {
    if (
      thread &&
      isChatThread(thread) &&
      (chat ||
        (!app.data.conversations &&
          (thread === 'crew' || app.data.roles.some((r) => r.id === thread))))
    )
      return <Chat thread={thread} focusRunId={run} />;
    if (app.data.roles.some((r) => r.id === thread && !r.retiredAt))
      return <Draft key={thread} agent={thread} />;
    return (
      <div className="tw-empty">
        <p>This conversation is no longer available.</p>
        <Button onClick={() => create()}>New standalone chat</Button>
      </div>
    );
  }
  if (job && !card)
    return (
      <div className="tw-empty">
        <p>This job is no longer available.</p>
        <Button onClick={() => app.go('home')}>Back to threads</Button>
      </div>
    );
  if (job || draft) return <Draft key={JSON.stringify([job, agent, draft])} agent={agent} />;
  return <Tools />;
};
