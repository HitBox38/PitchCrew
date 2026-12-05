import { useEffect, useRef, useState } from 'react';
import type { CardState } from '@pitchcrew/core';
import { useShallow } from 'zustand/react/shallow';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { closedStates } from '@/board-stages.ts';
import { canDragJob, statusDrop } from '../helpers.ts';
import { saveJobStatus, removeJob } from '../api.ts';
import { jobFocusTarget, restoreJobFocus } from '../focus.ts';
import type { JobReveal } from './useJobPage.ts';

export const useBoardJobMutations = () => {
  const moveJob = async (id: string, state: CardState, follow = false) => {
    const current = useWorkspaceStore.getState();
    const card = current.data?.cards.find((card) => card.id === id);
    if (
      !card ||
      !current.data ||
      current.working ||
      statusDrop(card, state, current.data).kind === 'blocked'
    )
      return;
    focus.current = jobFocusTarget(id);
    // Each card keeps its latest preview; a move ends only its own entry. Every move, even a
    // replaced preview's, counts as outstanding until it settles.
    const move = { from: card.state, to: state };
    setPending((moves) => ({ ...moves, [id]: move }));
    setOutstanding((count) => count + 1);
    try {
      await saveJobStatus(action, id, state);
      if (follow) current.setShowClosed(closedStates.includes(state));
    } catch {
      // The workspace action reports errors; clearing the preview restores the original card.
    } finally {
      // Show the page of the job focus returns to: the latest interaction's, not the last to settle.
      setReveal({ id: focus.current?.id ?? id });
      setOutstanding((count) => count - 1);
      setPending((moves) => {
        if (moves[id] !== move) return moves;
        const rest = { ...moves };
        delete rest[id];
        return rest;
      });
    }
  };

  const requestDelete = (id: string) => {
    focus.current = jobFocusTarget(id);
    setDeletingId(id);
  };

  const confirmDelete = async () => {
    const current = useWorkspaceStore.getState();
    const card = current.data?.cards.find((card) => card.id === deletingId);
    if (!card || !current.data || current.working || !canDragJob(card, current.data)) return;
    try {
      await removeJob(action, card.id);
      setDeletingId(null);
    } catch {
      // Keep the confirmation open and let the workspace action show the error.
    }
  };

  const { data, working, action } = useWorkspaceStore(
    useShallow((state) => ({
      data: state.data,
      working: state.working,
      action: state.action,
    })),
  );
  const [pending, setPending] = useState<Record<string, { from: CardState; to: CardState }>>({});
  const [outstanding, setOutstanding] = useState(0);
  const [reveal, setReveal] = useState<JobReveal>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const focus = useRef<ReturnType<typeof jobFocusTarget> | null>(null);
  const deletingCard = data?.cards.find((card) => card.id === deletingId) ?? null;
  const moving = outstanding > 0;
  // Focus returns once, to the latest interaction's job, after every move has settled.
  useEffect(() => {
    if (working || moving || deletingCard || !focus.current) return;
    restoreJobFocus(
      focus.current,
      data?.cards.find((card) => card.id === focus.current?.id)?.state,
    );
    focus.current = null;
  }, [working, moving, deletingCard, data]);

  return {
    data,
    working,
    pending,
    reveal,
    moveJob,
    requestDelete,
    deletingCard,
    confirmDelete,
    closeDelete: () => setDeletingId(null),
  };
};
