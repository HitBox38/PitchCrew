import { useRef } from 'react';
import { usePanelSize } from './usePanelSize.ts';
export { usePanelSize };
export const Grip = ({
  width,
  min,
  max,
  initial,
  change,
  limit,
  label,
  reverse,
}: ReturnType<typeof usePanelSize> & {
  label: string;
  reverse?: boolean;
}) => {
  const start = useRef({ x: 0, width });
  const pending = useRef(width);
  // Pointer capture can end before React commits the width. The live splitter
  // value also covers an immediate second drag or arrow key.
  const current = (grip: HTMLElement) => Number(grip.getAttribute('aria-valuenow')) || width;
  const direction = reverse ? -1 : 1;
  return (
    // A focusable ARIA window splitter tracks a value and supports arrow keys.
    <div
      className="tw-grip"
      data-reverse={reverse || undefined}
      // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
      role="separator"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- A focusable separator is an interactive window splitter.
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuenow={width}
      aria-valuemin={min}
      aria-valuemax={max}
      onDoubleClick={() => change(initial)}
      onKeyDown={(event) => {
        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight')
          change(current(event.currentTarget) + direction * (event.key === 'ArrowLeft' ? -12 : 12));
        else if (event.key === 'Home') change(min);
        else if (event.key === 'End') change(max);
        else return;
        event.preventDefault();
      }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        event.currentTarget.closest('.tw-rail')?.setAttribute('data-resizing', '');
        pending.current = current(event.currentTarget);
        start.current = { x: event.clientX, width: pending.current };
      }}
      onLostPointerCapture={(event) => {
        event.currentTarget.closest('.tw-rail')?.removeAttribute('data-resizing');
        if (pending.current !== start.current.width) change(pending.current);
      }}
      onPointerMove={(event) => {
        const grip = event.currentTarget;
        if (!grip.hasPointerCapture(event.pointerId)) return;
        const panel = grip.closest<HTMLElement>(reverse ? '.tw-inspector' : '.tw-rail');
        const next = limit(start.current.width + direction * (event.clientX - start.current.x));
        pending.current = next;
        panel?.style.setProperty(reverse ? 'width' : '--sidebar-width', next + 'px');
        grip.setAttribute('aria-valuenow', String(next));
      }}
    />
  );
};
