import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

export const ToolEmpty = ({
  icon: Icon,
  title,
  children,
}: {
  icon: LucideIcon;
  title: string;
  children?: ReactNode;
}) => (
  <div className="tw-tool-empty">
    <Icon size={24} strokeWidth={1.5} aria-hidden="true" />
    <h2>{title}</h2>
    {children}
  </div>
);
