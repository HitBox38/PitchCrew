import { Button } from '@pitchcrew/design-system/button';
import { SettingsSection } from '@/SettingsPage/components/SettingsSection.tsx';
import { RefreshCw } from 'lucide-react';
import { ExternalMcpSteps } from './components/ExternalMcpSteps.tsx';
import { externalMcpScope } from './helpers.ts';
import { useExternalMcp } from './hooks/useExternalMcp.ts';

export const ExternalMcpSettings = () => {
  const { info, error, busy, saved, refresh, configure } = useExternalMcp();
  const iconClass = busy ? 'animate-spin motion-reduce:animate-none' : '';
  const actions =
    !info || error ? (
      <Button variant="outline" size="sm" disabled={busy} onClick={refresh}>
        <RefreshCw size={14} aria-hidden="true" className={iconClass} /> Check again
      </Button>
    ) : undefined;
  return (
    <div aria-busy={busy}>
      <SettingsSection
        id="external-mcp-heading"
        title="Local agent apps"
        scope={externalMcpScope(info)}
        description="Let an agent in another local app read your workspace or ask your crew to work."
        actions={actions}
      >
        {error ? (
          <p className="form-error" role="alert">
            {error}
          </p>
        ) : null}
        {!info && !error ? <p className="quiet">Checking external agent access…</p> : null}
        {info ? (
          <ExternalMcpSteps
            info={info}
            busy={busy}
            saved={saved}
            configure={configure}
            refresh={refresh}
          />
        ) : null}
      </SettingsSection>
    </div>
  );
};
