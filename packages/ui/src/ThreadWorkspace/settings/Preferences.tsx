import { SettingsCompact } from '@/SettingsPage/layout-context.ts';
import { settingsSections } from '@/SettingsPage/constants.ts';
import { useCompactSettings } from '@/SettingsPage/hooks/useCompactSettings.ts';
import { useSavedStamps } from '@/SettingsPage/hooks/useSavedStamps.ts';
import { useSettingFocus } from '@/SettingsPage/hooks/useSettingFocus.ts';
import type { SettingsSection } from '@/SettingsPage/helpers.ts';
import {
  AnalyticsSettings,
  BackgroundServiceSettings,
  ConnectorSettings,
  ExternalMcpSettings,
  JobSourcesSettings,
  PacketRulesSettings,
  RemoteMcpSettings,
  RuntimeSettings,
  WritingSettings,
} from '@/SettingsPage/panels.ts';
import { DataSettings } from '@/SettingsPage/components/DataSettings.tsx';
import { General } from './General.tsx';
import { threadSettingEntries } from './entries.ts';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import type { WorkspaceProps } from './types.ts';

type Props = WorkspaceProps & { section: SettingsSection };
const Updates = retryableLazy(() => import('./Updates.tsx'), 'Updates');

const Controls = ({ section, ...props }: Props) => {
  const { data } = props;
  switch (section) {
    case 'general':
      return <General />;
    case 'writing':
      return <WritingSettings />;
    case 'rules':
      return data.packetRules ? (
        <PacketRulesSettings state={data.packetRules} />
      ) : (
        <output>Packet rules are unavailable for this workspace.</output>
      );
    case 'accounts':
      return (
        <>
          <ConnectorSettings {...props} />
          <ExternalMcpSettings />
          <RemoteMcpSettings />
        </>
      );
    case 'sources':
      return <JobSourcesSettings />;
    case 'runtimes':
      return <RuntimeSettings runtimes={data.runtimes} />;
    case 'updates':
      return <Updates data={data} />;
    case 'privacy':
      return <AnalyticsSettings />;
    case 'data':
      return (
        <>
          <DataSettings directory={data.dataDirectory} />
          <BackgroundServiceSettings />
        </>
      );
  }
};

export const Preferences = (props: Props) => {
  const [compact, layout] = useCompactSettings();
  const { root, status } = useSavedStamps();
  const section = settingsSections.find(({ id }) => id === props.section);
  useSettingFocus(threadSettingEntries);
  return (
    <div className="thread-pref-scroll" ref={layout}>
      <SettingsCompact value={compact}>
        <div ref={root} className="thread-pref-column thread-pref-controls">
          {props.section === 'general' ? null : (
            <p className="thread-pref-scope">{section?.scope}</p>
          )}
          <Controls {...props} />
          <output ref={status} className="sr-only" aria-live="polite" />
        </div>
      </SettingsCompact>
    </div>
  );
};
