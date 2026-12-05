import { Switch } from '@pitchcrew/design-system/switch';
import { useDevicePreferences } from '../../lib/device-preferences.ts';
import { SettingRow } from '@/SettingsPage/components/SettingRow.tsx';

export const DiagnosticSettings = () => {
  const allowed = useDevicePreferences((state) => state.analytics);
  const enabled = useDevicePreferences((state) => state.diagnostics);
  const setEnabled = useDevicePreferences((state) => state.setDiagnostics);
  return (
    <SettingRow
      id="diagnostic-analytics"
      title="Share diagnostics"
      description="Send reliability measurements, failed tool names with a fixed failure type (never the error message or tool content), and agent-written bug or missing-capability reports to PostHog, including expected and actual behavior. Reports should omit private content; common identifiers are redacted. Requires usage analytics."
    >
      <Switch
        id="diagnostic-analytics"
        aria-labelledby="diagnostic-analytics-label"
        aria-describedby="diagnostic-analytics-description"
        checked={allowed && enabled}
        disabled={!allowed}
        onCheckedChange={setEnabled}
      />
    </SettingRow>
  );
};
