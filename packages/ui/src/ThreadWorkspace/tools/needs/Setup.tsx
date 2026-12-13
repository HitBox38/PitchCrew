import { ArrowRight, Circle, CircleCheck } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { useOnboarding } from '@/Onboarding/hooks/useOnboarding.ts';
import { checklistFooter, setupChecklistView } from '@/Onboarding/helpers.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';

export const Setup = () => {
  const { data, save, error, working } = useOnboarding();
  const setAdd = useWorkspaceStore((state) => state.setAdd);
  const { go } = useWorkspaceNavigation();
  if (!data) return null;
  const { count, progress, crewDescription, complete } = setupChecklistView(data);
  const footer = checklistFooter(complete, working);
  const steps = [
    { id: 'profile', title: 'Add your background to Profile', open: () => go('profile') },
    { id: 'crew', title: 'Check your crew', open: () => go('crew') },
    { id: 'job', title: 'Add a job', open: () => (progress.job ? go('pipeline') : setAdd(true)) },
  ] as const;
  return (
    <section className="tw-setup" aria-label="Workspace setup">
      <div className="tw-tool-line">
        <h2>Workspace setup</h2>
        <span className="quiet">{count} of 3</span>
        <span className="tw-fill" />
        <Button
          variant={footer.variant}
          size="sm"
          disabled={working}
          onClick={() => void save(footer.action)}
        >
          {footer.label}
        </Button>
      </div>
      {steps.map(({ id, title, open }) => (
        <Button
          key={id}
          className="tw-setup-step"
          variant="ghost"
          disabled={working}
          onClick={open}
        >
          {progress[id] ? (
            <CircleCheck className="text-moss" aria-label="Complete" />
          ) : (
            <Circle aria-label="To do" />
          )}
          <span>
            {title}
            {id === 'crew' ? <small>{crewDescription}</small> : null}
          </span>
          <ArrowRight aria-hidden="true" />
        </Button>
      ))}
      {error ? (
        <p role="alert" className="form-error">
          {error}
        </p>
      ) : null}
    </section>
  );
};
