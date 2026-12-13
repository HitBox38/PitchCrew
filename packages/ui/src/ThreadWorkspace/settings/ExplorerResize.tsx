import { useState } from 'react';
import { Separator } from '@pitchcrew/design-system/separator';
import { explorerBounds } from '@/components/ProfileView/layout.ts';
import type { ProfileWorkspaceModel } from '@/components/ProfileView/types.ts';

/** The file list is anchored on the right, so dragging the handle left widens it. */
export const ExplorerResize = ({ workspace }: { workspace: ProfileWorkspaceModel }) => {
  const { explorerWidth: width, resizeExplorer: resize } = workspace;
  const [dragging, setDragging] = useState(false);
  const { min, max, initial } = explorerBounds;
  return (
    <Separator
      render={<div />}
      tabIndex={0}
      orientation="vertical"
      aria-orientation="vertical"
      aria-label="Resize notes explorer"
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={width}
      aria-controls="profile-explorer"
      title="Drag to resize the explorer. Double-click to reset."
      className="profile-resizer"
      data-dragging={dragging || undefined}
      onKeyDown={(event) => {
        const sizes: Record<string, number> = {
          ArrowLeft: width + 16,
          ArrowRight: width - 16,
          Home: min,
          End: max,
        };
        const value = sizes[event.key];
        if (value === undefined) return;
        event.preventDefault();
        resize(value);
      }}
      onDoubleClick={() => resize(initial)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const rect = event.currentTarget.parentElement?.getBoundingClientRect();
        if (rect) resize(rect.right - event.clientX - 4, false);
      }}
      onLostPointerCapture={() => {
        setDragging(false);
        resize(width);
      }}
    />
  );
};
