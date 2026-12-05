import type { ReactNode } from 'react';
import { Globe, Hand } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { clayBrowserPlaceholderState } from '../presentation.ts';

const placeholderIcons = { globe: Globe, hand: Hand };

/** The empty and opening page: one orb, a sentence and the existing action. */
export const ClayBrowserPlaceholder = ({
  loading,
  opened,
  manual,
  name,
  working,
  act,
  children,
}: {
  loading: boolean;
  opened: boolean;
  manual: boolean;
  name?: string;
  working: boolean;
  act: () => void;
  children?: ReactNode;
}) => {
  const view = clayBrowserPlaceholderState({ loading, opened, manual, name });
  const ActionIcon = view.action ? placeholderIcons[view.action.icon] : null;
  return (
    <div className="browser-placeholder clay-browser-state" aria-busy={loading}>
      <div className="clay-browser-orb" data-raised={view.raisedAttr} aria-hidden="true">
        {loading ? <span className="clay-job-spinner" /> : <Globe />}
      </div>
      <h3 role={view.headingRole}>{view.heading}</h3>
      <p>{view.body}</p>
      {/* A usable blank tab needs no button: the address field above is the action. */}
      {view.action && ActionIcon ? (
        <Button size="sm" variant={view.action.variant} disabled={working} onClick={act}>
          <ActionIcon size={15} />
          {view.action.label}
        </Button>
      ) : null}
      {!loading ? children : null}
    </div>
  );
};
