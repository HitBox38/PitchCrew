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
        Each job is a project. Start a thread with one or more agents. When you create a suggested
        next step, the current thread moves to Settled.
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
