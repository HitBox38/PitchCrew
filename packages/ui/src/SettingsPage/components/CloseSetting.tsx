import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { Switch } from '@pitchcrew/design-system/switch';
import { SettingRow } from './SettingRow.tsx';

export const CloseSetting = () => {
  const enabled = useDevicePreferences((state) => state.askOnClose);
  const setEnabled = useDevicePreferences((state) => state.setAskOnClose);
  if (!window.pitchcrewSetAskOnClose) return null;
  return (
    <SettingRow
      id="ask-on-close"
      title="Ask before closing Pitchcrew"
      description="Choose whether to shut down Pitchcrew or keep it running in the background."
    >
      <Switch
        id="ask-on-close"
        aria-labelledby="ask-on-close-label"
        aria-describedby="ask-on-close-description"
        checked={enabled}
        onCheckedChange={setEnabled}
      />
    </SettingRow>
  );
};
