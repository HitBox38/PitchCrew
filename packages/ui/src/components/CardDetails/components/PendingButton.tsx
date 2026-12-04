import { Button } from '@pitchcrew/design-system/button';
import { LoaderCircle } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';

type PendingButtonProps = Omit<ComponentProps<typeof Button>, 'onClick'> & {
  /** A returned promise keeps this control pending until it settles. */
  perform: () => unknown;
  /** Shown before the label, replaced by the spinner while pending. */
  icon?: ReactNode;
};

/**
 * Only the pressed control shows a request in flight: disabled, busy and spinning beside its own
 * label. Key it by operation and target (`key={action.key ?? label}`) so a different action, or the
 * same action on a new target, never inherits this pending state.
 */
export const PendingButton = ({
  perform,
  icon,
  disabled,
  children,
  ...props
}: PendingButtonProps) => {
  const [pending, setPending] = useState(false);
  const press = () => {
    const result = perform();
    if (typeof (result as PromiseLike<unknown> | undefined)?.then !== 'function') return;
    setPending(true);
    const settle = () => setPending(false);
    (result as PromiseLike<unknown>).then(settle, settle);
  };
  return (
    <Button
      {...props}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      onClick={press}
    >
      {pending ? (
        <LoaderCircle size={14} className="spin motion-reduce:animate-none" aria-hidden="true" />
      ) : (
        icon
      )}
      {children}
    </Button>
  );
};
