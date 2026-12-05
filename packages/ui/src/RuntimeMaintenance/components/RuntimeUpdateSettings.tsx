import { Switch } from '@pitchcrew/design-system/switch';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { useLocation } from '@tanstack/react-router';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { SettingRow } from '@/SettingsPage/components/SettingRow.tsx';
import { ChevronDown } from 'lucide-react';

export const RuntimeUpdateSettings = () => {
  const maintenance = useWorkspaceStore((state) => state.data?.runtimeMaintenance);
  const act = useWorkspaceStore((state) => state.act);
  const working = useWorkspaceStore((state) => state.working);
  const targeted = useLocation({
    select: (location) => location.hash === 'automatic-runtime-updates',
  });
  const navigation = useLocation({ select: (location) => location.state.settingsFocus });
  if (!maintenance) return null;
  const preference = (
    <div className="settings-list settings-preferences">
      <SettingRow
        id="automatic-runtime-updates"
        title="Check for updates daily"
        description={
          maintenance.enabled
            ? 'Checks run while Pitchcrew is running; updates install only when you choose.'
            : 'Checks run while Pitchcrew is running; updates install only when you choose. Release checks are disabled for this installation.'
        }
      >
        <Switch
          id="automatic-runtime-updates"
          aria-labelledby="automatic-runtime-updates-label"
          aria-describedby="automatic-runtime-updates-description"
          checked={maintenance.automatic}
          disabled={working || !maintenance.enabled}
          onCheckedChange={(automatic) =>
            act('/runtimes/updates/preferences', 'PUT', { automatic })
          }
        />
      </SettingRow>
    </div>
  );
  return maintenance.enabled ? (
    preference
  ) : (
    <Collapsible
      key={`${targeted}-${navigation ?? ''}`}
      className="settings-disclosure"
      defaultOpen={targeted}
    >
      <CollapsibleTrigger className="settings-disclosure-trigger">
        <ChevronDown size={14} aria-hidden="true" /> Update checks disabled
      </CollapsibleTrigger>
      <CollapsibleContent>{preference}</CollapsibleContent>
    </Collapsible>
  );
};
