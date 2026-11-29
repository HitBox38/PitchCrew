import type { Snapshot } from '@pitchcrew/core';
import type { ContextMenuProps } from '@pitchcrew/design-system/context-menu';
import { useLayoutEffect, useRef, useState } from 'react';
import { jobMenuRow } from '../context-events.ts';

export const useJobMenuTarget = (data: Snapshot) => {
  const [target, setTarget] = useState<{ row: HTMLElement; open: boolean } | null>(null);
  const managesFocus = useRef(false);
  const card =
    target && data.cards.find((candidate) => candidate.id === target.row.dataset.boardJob);
  // A refresh can move or remove the card while its menu is open.
  useLayoutEffect(() => {
    if (!target?.open || !target.row.parentElement) return;
    const observer = new MutationObserver(() => {
      if (!target.row.isConnected) setTarget((current) => (current === target ? null : current));
    });
    observer.observe(target.row.parentElement, { childList: true });
    return () => observer.disconnect();
  }, [target]);
  const onOpenChange: NonNullable<ContextMenuProps['onOpenChange']> = (next, details) => {
    if (next) {
      const source = jobMenuRow(details.trigger) ?? jobMenuRow(details.event.target);
      if (!source) return details.cancel();
      managesFocus.current = false;
      setTarget({ row: source, open: true });
    } else {
      setTarget((current) => current && { ...current, open: false });
    }
  };
  return {
    card,
    focus: {
      handOff: () => {
        managesFocus.current = true;
      },
      restore: () => !managesFocus.current,
    },
    root: {
      open: !!card && !!target?.open,
      onOpenChange,
      onOpenChangeComplete: (visible: boolean) => {
        if (!visible) setTarget((current) => (current?.open ? current : null));
      },
    },
  };
};
