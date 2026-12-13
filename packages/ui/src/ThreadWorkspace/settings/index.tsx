import { Suspense } from 'react';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { SettingsErrorBoundary } from '@/SettingsPage/components/SettingsErrorBoundary.tsx';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useSelectedSetting } from './useSelectedSetting.ts';
import { useFindShortcut } from './useFindShortcut.ts';
import './settings.css';

const Preferences = retryableLazy(() => import('./Preferences.tsx'), 'Preferences');
const Profile = retryableLazy(() => import('./Profile.tsx'), 'Profile');
const Skills = retryableLazy(() => import('./Skills.tsx'), 'Skills');
const Routines = retryableLazy(() => import('./Routines.tsx'), 'Routines');
const Insights = retryableLazy(() => import('./Insights.tsx'), 'Insights');

export const ThreadSettings = () => {
  const section = useSelectedSetting();
  const data = useWorkspaceStore((state) => state.data);
  const action = useWorkspaceStore((state) => state.action);
  const working = useWorkspaceStore((state) => state.working);
  useFindShortcut();
  if (!data) return null;
  const props = { data, action, working };
  const content = () => {
    switch (section) {
      case 'profile':
        return <Profile {...props} />;
      case 'skills':
        return <Skills {...props} />;
      case 'routines':
        return <Routines {...props} />;
      case 'insights':
        return <Insights />;
      default:
        return <Preferences section={section} {...props} />;
    }
  };
  return (
    <div className="thread-prefs" data-area={section}>
      <SettingsErrorBoundary key={section}>
        <Suspense fallback={<output className="thread-pref-wait">Loading settings…</output>}>
          {content()}
        </Suspense>
      </SettingsErrorBoundary>
    </div>
  );
};
