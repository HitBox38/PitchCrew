import type { RuntimeInfo, RuntimeMaintenanceState, RuntimeUpdateInfo } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { SourceBlock } from '@/components/SourceBlock/index.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { RuntimeAuthentication } from './RuntimeAuthentication.tsx';
import { RefreshCw } from 'lucide-react';
import { runtimeLabels } from '@/lib/labels.ts';
import { runtimeDetailsState } from '../helpers.ts';

export const RuntimeDetails = ({
  runtime,
  update,
  authentication,
}: {
  runtime: RuntimeInfo;
  update?: RuntimeUpdateInfo;
  authentication: RuntimeMaintenanceState['authentication'];
}) => {
  const act = useWorkspaceStore((store) => store.act);
  const working = useWorkspaceStore((store) => store.working);
  const details = runtimeDetailsState(runtime, update, authentication);
  const busy = working || details.running;
  return (
    <div className="settings-runtime-details wrap-anywhere">
      {runtime.usageLimit ? (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          disabled={busy}
          onClick={() =>
            act(`/runtimes/${runtime.id}/limit/clear`, 'POST', {}, 'Runtime limit cleared')
          }
        >
          Retry now
        </Button>
      ) : null}
      {details.missingAuth.map((entry) => (
        <RuntimeAuthentication key={entry.model} model={entry.model} result={entry.result} />
      ))}
      <div>
        <h4>Installation</h4>
        <p className="quiet">{runtime.detail}</p>
        {update ? <p className="quiet mt-1">{update.detail}</p> : null}
        {details.checkLine ? <p className="quiet mt-1">{details.checkLine}</p> : null}
      </div>
      {details.otherAuth.map((entry) => (
        <RuntimeAuthentication key={entry.model} model={entry.model} result={entry.result} />
      ))}
      {details.uncheckedSignIn ? (
        <p className="quiet">Sign-in has not been checked. Recheck after signing in to your CLI.</p>
      ) : null}
      {details.canRecheck ? (
        <Button
          variant="outline"
          size="sm"
          className="justify-self-start"
          disabled={busy}
          aria-label={`Recheck ${runtimeLabels[runtime.id]}`}
          onClick={() => act(`/runtimes/${runtime.id}/recheck`, 'POST', {}, 'Runtime checked')}
        >
          <RefreshCw size={14} aria-hidden="true" /> Recheck installation and sign-in
        </Button>
      ) : null}
      {details.manualCommand ? (
        <SourceBlock value={details.manualCommand} label="Manual update command" className="my-0" />
      ) : null}
    </div>
  );
};
