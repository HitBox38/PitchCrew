import { Link } from '@tanstack/react-router';
import { Button, buttonVariants } from '@pitchcrew/design-system/button';
import { ArrowRight } from 'lucide-react';
import type { AttentionItem } from '@/lib/attention.ts';
const kinds: Partial<Record<AttentionItem['kind'], string>> = {
  browser: 'approval',
  question: 'question',
  failure: 'failure',
  brief: 'brief',
  verify: 'submission',
  blocked: 'blocked queue',
};

export const QueueDestination = ({
  requests,
  subject,
  open,
}: {
  requests?: AttentionItem[];
  subject: string;
  open: () => void;
}) => {
  return (
    <>
      {requests?.length ? (
        requests.map((item, i) => {
          const number = requests.length > 1 ? ' ' + (i + 1) : '';
          return (
            <Link
              key={item.key}
              className={buttonVariants({ variant: 'ghost', size: 'sm' })}
              to="/"
              search={{ item: item.key }}
              aria-label={'Review ' + (kinds[item.kind] ?? 'request') + number + ' for ' + subject}
            >
              Review{number}
              <ArrowRight aria-hidden="true" />
            </Link>
          );
        })
      ) : (
        <Button variant="ghost" size="sm" onClick={open} aria-label={'Open ' + subject}>
          Open
          <ArrowRight aria-hidden="true" />
        </Button>
      )}
    </>
  );
};
