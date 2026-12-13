import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
type GroupProps = { icon: LucideIcon; title: string; count: number; children: ReactNode };

export const QueueGroup = ({ icon: Icon, title, count, children }: GroupProps) =>
  count ? (
    <section className="tw-queue-group" aria-label={title}>
      <h2 className="tw-tool-label">
        <Icon size={14} aria-hidden="true" />
        {title} · {count}
      </h2>
      {children}
    </section>
  ) : null;
