import { Button } from '@pitchcrew/design-system/button';
import { Modal } from '@/components/Modal/index.tsx';
import { useOnboarding } from '@/Onboarding/hooks/useOnboarding.ts';
import { ApprovalIntroduction } from '@/Onboarding/components/ApprovalIntroduction.tsx';
import { useThreadFrame } from './context.ts';

export const Welcome = () => {
  const { working, save, error } = useOnboarding();
  const { app } = useThreadFrame();
  return (
    <Modal
      title="Welcome to your job threads"
      className="tw-welcome"
      onClose={() => void save('dismissed')}
    >
      <p>
        Add a posting to give it a thread. Ask the crew about fit, check the brief, then choose when
        to draft.
      </p>
      <p>Open Needs you to review questions, requests and packets across all your jobs.</p>
      <ApprovalIntroduction />
      {error && <p role="alert">{error}</p>}
      <footer>
        <Button variant="ghost" disabled={working} onClick={() => void save('dismissed')}>
          Set up later
        </Button>
        <Button disabled={working} onClick={() => void save('setup').then(() => app.go('home'))}>
          Start setup
        </Button>
      </footer>
    </Modal>
  );
};
