'use client';

// Adapted from Intent UI's shadcn registry components:
// - https://intentui.com/r/time-field
// - https://intentui.com/r/date-field (DateInput)
import {
  TimeField as TimeFieldPrimitive,
  type TimeFieldProps,
  type TimeValue,
} from 'react-aria-components/TimeField';
import { cn } from '../../lib/utils.ts';

export { TimeInput } from './components/TimeInput.tsx';

export const TimeField = <T extends TimeValue>({ className, ...props }: TimeFieldProps<T>) => {
  return (
    <TimeFieldPrimitive
      {...props}
      data-slot="time-field"
      className={(state) =>
        cn(
          'primitive:flex primitive:flex-col primitive:gap-1.5',
          typeof className === 'function' ? className(state) : className,
        )
      }
    />
  );
};
