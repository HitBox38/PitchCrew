import { useState, type ReactNode } from 'react';
import type { RuntimeAuthMethod, RuntimeAuthState } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { AuthMethodPicker } from './AuthMethodPicker.tsx';
import { AuthLogout } from './AuthLogout.tsx';
import { authStartState, startAuthMethod } from '../presentation.ts';
import type { RuntimeSetupRequest } from '../types.ts';

export const AuthStart = ({
  auth,
  methods,
  request,
  disabled,
  signedIn,
  children,
  started,
}: {
  auth: RuntimeAuthState;
  methods: RuntimeAuthMethod[];
  request: RuntimeSetupRequest;
  disabled: boolean;
  signedIn: boolean;
  children: ReactNode;
  started: (requested: boolean) => void;
}) => {
  const [choice, setChoice] = useState('');
  const state = authStartState(auth, methods, choice, signedIn);
  const { startMethodId } = state;
  return (
    <>
      <AuthMethodPicker
        methods={methods}
        selected={state.selectedId}
        change={setChoice}
        disabled={disabled}
      />
      {state.supported ? (
        <p className="quiet">{state.scopeNote}</p>
      ) : (
        <p className="settings-callout">
          This runtime does not advertise an in-app sign-in method. Configure credentials below or
          follow its CLI instructions, then recheck.
        </p>
      )}
      <div className="settings-row-actions">
        {startMethodId ? (
          <Button
            id="runtime-auth-start"
            variant={state.startVariant}
            disabled={disabled}
            onClick={() => startAuthMethod(request, startMethodId, started)}
          >
            {state.startLabel}
          </Button>
        ) : null}
        {children}
        {auth.canLogout ? (
          <AuthLogout
            request={request}
            disabled={disabled}
            workspace={auth.credentialScope === 'workspace'}
            runtime={auth.runtime}
          />
        ) : null}
      </div>
    </>
  );
};
