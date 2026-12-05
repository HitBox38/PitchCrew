import type { RuntimeInfo, RuntimeSetupInfo } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { RuntimeUpdateAction } from '@/RuntimeMaintenance/components/RuntimeUpdateAction.tsx';
import { RuntimeUpdate } from '@/RuntimeMaintenance/components/RuntimeUpdate.tsx';
import { ExecutableSettings } from './ExecutableSettings.tsx';
import { InstallOperation } from './InstallOperation.tsx';
import { runtimeInstallationState } from '../presentation.ts';
import type { RuntimeSetupRequest } from '../types.ts';

export const RuntimeInstallation = ({
  runtime,
  setup,
  request,
  working,
  active,
  path,
  change,
  dirty,
  save,
}: {
  runtime: RuntimeInfo;
  setup: RuntimeSetupInfo;
  request: RuntimeSetupRequest;
  working: boolean;
  active: boolean;
  path: string;
  change: (path: string) => void;
  dirty: boolean;
  save: () => Promise<void>;
}) => {
  const update = useWorkspaceStore((store) =>
    store.data?.runtimeMaintenance?.updates.find((entry) => entry.id === runtime.id),
  );
  const state = runtimeInstallationState({ runtime, setup, update, working, active });
  return (
    <div className="settings-stack">
      <h3>Install and verify</h3>
      <div className="settings-callout">
        <strong>{state.statusHeading}</strong>
        <p className="quiet">{runtime.detail}</p>
      </div>
      <p className="quiet">{setup.installDetail}</p>
      {update ? <RuntimeUpdate update={update} /> : null}
      {state.busySummary ? <p className="quiet">{state.busySummary}</p> : null}
      <InstallOperation
        operation={setup.operation}
        collapsed={state.collapsePreviousOperation}
        request={request}
        working={working}
      />
      <div className="settings-row-actions">
        {setup.canInstall ? (
          <Button disabled={state.disabled} onClick={() => void request('/install')}>
            {state.installLabel}
          </Button>
        ) : null}
        {update ? <RuntimeUpdateAction update={update} /> : null}
        {state.canRecheck ? (
          <Button
            variant="outline"
            disabled={state.disabled}
            onClick={() => void request('/recheck')}
          >
            Recheck installation
          </Button>
        ) : null}
      </div>
      <ExecutableSettings
        setup={setup}
        path={path}
        change={change}
        save={save}
        disabled={state.disabled}
        dirty={dirty}
      />
    </div>
  );
};
