import { AppearanceSettings } from './AppearanceSettings.tsx';
import { ChatReadingWidth } from './ChatReadingWidth.tsx';
import { CloseSetting } from './CloseSetting.tsx';
import { IntroductionSetting } from './IntroductionSetting.tsx';
import { NotificationSettings } from './NotificationSettings.tsx';
import { ThreadSetting } from './ThreadSetting.tsx';

export const GeneralSettings = () => (
  <div className="settings-general">
    <AppearanceSettings />
    <div className="settings-list settings-preferences" aria-label="Preferences on this device">
      <ThreadSetting />
      <ChatReadingWidth />
      <NotificationSettings />
      <CloseSetting />
    </div>
    <IntroductionSetting />
  </div>
);
