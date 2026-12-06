import { useEffect, useRef, type ComponentProps } from 'react';
import type { DayButton } from 'react-day-picker';
import { Button } from '../../button/index.tsx';
import { cn } from '../../../lib/utils.ts';

const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

export const CalendarDayButton = ({
  className,
  day,
  modifiers,
  ...props
}: ComponentProps<typeof DayButton>) => {
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (modifiers.focused) ref.current?.focus();
  }, [modifiers.focused]);
  return (
    <Button
      ref={ref}
      variant="ghost"
      className={cn('calendar-day-button', className)}
      data-day={isoDay(day.date)}
      data-selected={modifiers.selected || undefined}
      {...props}
    />
  );
};
