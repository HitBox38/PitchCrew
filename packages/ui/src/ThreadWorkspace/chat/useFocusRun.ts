import { useEffect, useRef } from 'react';

/** Opening a thread at one run centres and focuses it once, as soon as it renders. */
export const useFocusRun = (runId: string | undefined, loading: boolean, items: unknown) => {
  const focused = useRef(false);
  useEffect(() => {
    if (loading || !runId || focused.current) return;
    const run = document.getElementById(`run-${runId}`);
    if (!run) return;
    focused.current = true;
    run.scrollIntoView({ block: 'center' });
    run.focus({ preventScroll: true });
  }, [loading, runId, items]);
};
