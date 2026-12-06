import { Button } from '@pitchcrew/design-system/button';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { RuntimeConnectionSettings } from '@/RuntimeConnectionSettings/index.tsx';
import { RuntimeAccountDetails } from './RuntimeAccountDetails.tsx';
import type { RuntimeSignInProps } from '../types.ts';
import { NativeSignIn } from './NativeSignIn.tsx';
import { runtimeSignInState } from '../presentation.ts';

export const RuntimeSignIn = ({
  runtime,
  auth,
  request,
  working,
  active,
  busy,
  visible,
  onConnectionDirty,
  onConnectionWorking,
  connectionDirty,
  connectionRevision,
  onConnectionSaved,
  refreshSetup,
}: RuntimeSignInProps) => {
  const authentication = useWorkspaceStore(
    (store) => store.data?.runtimeMaintenance?.authentication,
  );
  const state = runtimeSignInState({
    runtime,
    auth,
    authentication,
    working,
    active,
    busy,
    connectionDirty,
  });
  return (
    <div className="settings-stack">
      <h3>{state.heading}</h3>
      <p className="quiet">{state.summary}</p>
      {state.showNativeSignIn ? (
        <NativeSignIn
          auth={auth}
          request={request}
          working={working}
          disabled={state.nativeDisabled}
          signedIn={state.signedIn}
          visible={visible}
          revision={connectionRevision}
          methodsSettled={refreshSetup}
        >
          <Button
            variant={state.recheckVariant}
            disabled={state.recheckDisabled}
            onClick={() => void request('/recheck')}
          >
            Recheck sign-in
          </Button>
        </NativeSignIn>
      ) : null}
      {connectionDirty ? (
        <p className="quiet">Save or discard your credential changes before starting sign-in.</p>
      ) : null}
      {state.showInstallNotice ? (
        <p className="quiet">Finish installing a compatible runtime before signing in.</p>
      ) : null}
      {state.showConnectionSettings ? (
        <RuntimeConnectionSettings
          runtime={runtime.id}
          blocked={state.connectionBlocked}
          onDirtyChange={onConnectionDirty}
          onWorkingChange={onConnectionWorking}
          onSaved={onConnectionSaved}
          recovery={state.recovery}
        />
      ) : null}
      {state.showAccountDetails ? <RuntimeAccountDetails runtime={runtime.id} /> : null}
    </div>
  );
};
