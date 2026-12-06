import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { checklistFooter, setupChecklistView } from '../helpers.ts';
import type { OnboardingActions } from '../types.ts';
import { SetupItem } from './SetupItem.tsx';

/** Three real requirements with one next step each; finishing appears only once all pass. */
export const SetupChecklist = ({
  data,
  working,
  error,
  save,
}: OnboardingActions & { data: Snapshot }) => {
  const { go } = useWorkspaceNavigation();
  const setAdd = useWorkspaceStore((state) => state.setAdd);
  const view = setupChecklistView(data);
  const footer = checklistFooter(view.complete, working);
  return (
    <section className="onboarding-checklist" aria-labelledby="setup-title">
      <header className="onboarding-checklist-heading">
        <h2 id="setup-title">Make this workspace yours</h2>
        <output>{view.count} of 3 ready</output>
      </header>
      <ol>
        <SetupItem
          title="Add your background"
          description="A profile note with your experience and goals."
          done={view.progress.profile}
          current={view.current === 'profile'}
          label="Add profile"
          action={() => go('profile')}
          disabled={working}
        />
        <SetupItem
          title="Set up your crew"
          description={view.crewDescription}
          done={view.progress.crew}
          status={view.crewStatus}
          current={view.current === 'crew'}
          label="Set up crew"
          action={() => go('crew')}
          disabled={working}
        />
        <SetupItem
          title="Bring your first job"
          description="A real job post you’re considering."
          done={view.progress.job}
          current={view.jobCurrent}
          label="Add a job"
          action={() => (view.progress.job ? go('pipeline') : setAdd(true))}
          disabled={working}
        />
      </ol>
      <footer className="onboarding-checklist-footer">
        <Button
          variant={footer.variant}
          size="sm"
          disabled={working}
          onClick={() => void save(footer.action)}
        >
          {footer.label}
        </Button>
      </footer>
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
};
