import { Button } from '@pitchcrew/design-system/button';
import { setupFooterState } from '../presentation.ts';

export const SetupFooter = ({
  section,
  ready,
  signedIn,
  working,
  loaded,
  secondary,
  recovery = false,
  select,
  close,
}: {
  section: string;
  ready: boolean;
  signedIn: boolean;
  working: boolean;
  loaded: boolean;
  secondary: boolean;
  recovery?: boolean;
  select: (section: string) => void;
  close: () => void;
}) => {
  const { status, action } = setupFooterState({
    section,
    ready,
    signedIn,
    working,
    loaded,
    secondary,
    recovery,
  });
  return (
    <footer className="runtime-setup-footer">
      <output className="quiet">{status}</output>
      <Button
        variant={action.variant}
        disabled={action.disabled}
        onClick={() => (action.nextSection ? select(action.nextSection) : close())}
      >
        {action.label}
      </Button>
    </footer>
  );
};
