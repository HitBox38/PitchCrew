import { updateSettingsView } from '../helpers.ts';
import { settingsTime } from '@/lib/settings-time.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { Button } from '@pitchcrew/design-system/button';
import { Switch } from '@pitchcrew/design-system/switch';
import { RefreshCw } from 'lucide-react';
import { ReleaseLink } from './ReleaseLink.tsx';
import { DesktopUpdateActions } from './DesktopUpdateActions.tsx';
import { SettingsSection } from '@/SettingsPage/components/SettingsSection.tsx';
import { SettingRow } from '@/SettingsPage/components/SettingRow.tsx';

export const UpdateSettings = () => {
  const info = useWorkspaceStore((state) => state.appUpdate);
  const native = useWorkspaceStore((state) => state.desktopUpdate);
  const loading = useWorkspaceStore((state) => state.checkingAppUpdate);
  const error = useWorkspaceStore((state) => state.appUpdateError);
  const check = useWorkspaceStore((state) => state.checkAppUpdate);
  const automatic = useDevicePreferences((state) => state.automaticUpdates);
  const setAutomatic = useDevicePreferences((state) => state.setAutomaticUpdates);
  const view = updateSettingsView({ info, native, loading, error, automatic });
  return (
    <SettingsSection
      id="updates-heading"
      title="Pitchcrew updates"
      scope="This device"
      description={view.versionLabel}
      actions={
        <Button
          variant="outline"
          size="sm"
          disabled={view.checkDisabled}
          onClick={() => void check()}
        >
          <RefreshCw size={14} aria-hidden="true" className={view.checkIconClass} />{' '}
          {view.checkLabel}
        </Button>
      }
    >
      <div className="settings-list settings-preferences">
        <SettingRow
          id="automatic-updates"
          title="Check automatically"
          description={view.automaticDescription}
        >
          <Switch
            id="automatic-updates"
            aria-labelledby="automatic-updates-label"
            aria-describedby="automatic-updates-description"
            checked={view.automaticChecked}
            onCheckedChange={setAutomatic}
            disabled={!view.automaticAvailable}
          />
        </SettingRow>
      </div>
      {view.showStatus ? (
        <output className="info-note block" aria-live="polite">
          {view.statusMessage}
        </output>
      ) : null}
      {view.checkedAt ? (
        <p className="quiet">Last checked {settingsTime(view.checkedAt)}.</p>
      ) : null}
      {view.releaseUrl ? <ReleaseLink url={view.releaseUrl} /> : null}
      <DesktopUpdateActions />
      {view.nativeDisabledNote !== null ? <p className="quiet">{view.nativeDisabledNote}</p> : null}
    </SettingsSection>
  );
};
