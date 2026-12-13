import { useEffect } from 'react';
import { Link } from '@tanstack/react-router';
import { composerState, emptyComposer, updateComposer } from '@/ChatView/composer-state.ts';
import { useThreadFrame } from '../context.ts';
import { clearDraftTarget } from './target.ts';

// Crew work can create a conversation while the user is composing the first message.
// Offer the unsent payload separately so a change of recipients never sends it.
export const keepFirstDraft = (key: string, thread: string) => {
  const { draft } = composerState(key);
  if (!draft.text.trim() && !draft.files.length) return;
  updateComposer(thread, (state) => ({
    ...state,
    kept: [
      ...state.kept,
      {
        id: crypto.randomUUID(),
        payload: draft,
        label: 'Unsent job draft',
      },
    ],
  }));
  updateComposer(key, (state) => (state.draft === draft ? emptyComposer : state));
  clearDraftTarget(key);
};
export const ResumeJob = ({ draftKey }: { draftKey: string }) => {
  const {
    app: { router },
    current,
  } = useThreadFrame();
  const id = current?.card?.id;
  const thread = current?.messageTarget?.id;
  useEffect(() => {
    if (!thread || !id || router.state.location.search.job !== id) return;
    keepFirstDraft(draftKey, thread);
    void router.navigate({ replace: true, to: '/chat/$thread', params: { thread } });
  }, [router, id, thread, draftKey]);
  if (!thread) return null;
  return (
    <div className="tw-empty">
      <Link to="/chat/$thread" params={{ thread }}>
        Open job thread
      </Link>
    </div>
  );
};
