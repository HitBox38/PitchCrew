import { RadioGroup } from '@base-ui/react/radio-group';
import { Radio } from '@base-ui/react/radio';
import { Switch } from '@pitchcrew/design-system/switch';
import { useDevicePreferences } from '@/lib/device-preferences.ts';
import { themeOptions } from '@/lib/theme-options.ts';
import { ChatReadingWidth } from '@/SettingsPage/components/ChatReadingWidth.tsx';
import { CloseSetting } from '@/SettingsPage/components/CloseSetting.tsx';
import { IntroductionSetting } from '@/SettingsPage/components/IntroductionSetting.tsx';
import { NotificationSettings } from '@/SettingsPage/components/NotificationSettings.tsx';
import { ThreadSetting } from '@/SettingsPage/components/ThreadSetting.tsx';
import { SettingRow } from '@/SettingsPage/components/SettingRow.tsx';
import { workingShelfEntry } from './entries.ts';

const WorkingShelf = () => {
  const enabled = useDevicePreferences((state) => state.workingShelf);
  const setEnabled = useDevicePreferences((state) => state.setWorkingShelf);
  const { target, label } = workingShelfEntry;
  return (
    <SettingRow
      id={target}
      title={label}
      description="Show working threads in a separate sidebar group."
    >
      <Switch
        id={target}
        aria-labelledby={`${target}-label`}
        aria-describedby={`${target}-description`}
        checked={enabled}
        onCheckedChange={setEnabled}
      />
    </SettingRow>
  );
};

const Theme = () => {
  const theme = useDevicePreferences((state) => state.theme);
  const setTheme = useDevicePreferences((state) => state.setTheme);
  return (
    <div className="settings-row settings-row-stacked">
      <span>
        <strong id="appearance-heading" tabIndex={-1}>
          Appearance
        </strong>
        <span className="quiet block">Choose the theme on this device.</span>
      </span>
      <RadioGroup
        className="settings-segment"
        aria-labelledby="appearance-heading"
        value={theme}
        onValueChange={(value) => setTheme(value as typeof theme)}
      >
        {themeOptions.map(({ id, label, icon: Icon }) => (
          <Radio.Root key={id} value={id} className="settings-segment-option thread-pref-theme">
            <Icon size={14} aria-hidden="true" />
            {label}
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
};

export const General = () => (
  <>
    <section aria-labelledby="thread-pref-layout">
      <h2 id="thread-pref-layout">Layout</h2>
      <ThreadSetting />
      <Theme />
      <ChatReadingWidth />
      <WorkingShelf />
    </section>
    <section aria-labelledby="thread-pref-device">
      <h2 id="thread-pref-device">App behavior</h2>
      <NotificationSettings />
      <CloseSetting />
      <IntroductionSetting />
    </section>
  </>
);
