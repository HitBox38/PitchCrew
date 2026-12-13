import { useState, useRef, useLayoutEffect, useCallback } from 'react';
import { focusAfterReveal, questionReturnFocus } from '@/UserQuestions/focus.ts';
import type { AttentionItem } from '@/lib/attention.ts';
import { NeedsBody } from '@/HomePage/components/NeedsBody/index.tsx';
import { DeskToolsContext } from '@/HomePage/hooks/useDeskTools.ts';
import { useThreadFrame } from './context.ts';

export const ThreadRequest = ({ item }: { item: AttentionItem }) => {
  const { app } = useThreadFrame();
  const [armedAt] = useState(() => performance.now());
  const [focusWithin, focus] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const [href] = useState(() => window.location.href);
  const restore = useCallback(() => {
    focusAfterReveal(() => {
      if (href !== window.location.href) return null;
      return (
        document.querySelector<HTMLButtonElement>('.tw-asks button[aria-expanded="true"]') ??
        document.querySelector<HTMLButtonElement>('.tw-asks button') ??
        questionReturnFocus() ??
        document.getElementById('main')
      );
    });
  }, [href]);
  useLayoutEffect(() => {
    const request = root.current;
    return () => {
      if (request?.contains(document.activeElement)) restore();
    };
  }, [restore]);
  return (
    <div
      ref={root}
      className="tw-request"
      data-needs-key={item.key}
      onFocus={() => focus(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) focus(false);
      }}
    >
      <DeskToolsContext
        value={{
          compactBrowser: true,
          // Unlike the desk, this surface has no settled record. Keep the success toast.
          act: () => app.action,
          openCard: app.openCard,
          lost: restore,
          resolved: restore,
        }}
      >
        <NeedsBody data={app.data} item={item} open armedAt={armedAt} focusWithin={focusWithin} />
      </DeskToolsContext>
    </div>
  );
};
