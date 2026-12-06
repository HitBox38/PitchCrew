import type { ReactNode } from 'react';
import type { RuntimeAuthMethod, RuntimeAuthState } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import type { RuntimeSetupRequest } from '../types.ts';
import { AuthStart } from './AuthStart.tsx';

export const NativeSignInIdle = ({
  auth,
  methods,
  error,
  findingMethods,
  retry,
  request,
  disabled,
  startDisabled,
  signedIn,
  started,
  children,
}: {
  auth: RuntimeAuthState;
  methods: RuntimeAuthMethod[];
  error: string;
  findingMethods: boolean;
  retry: () => void;
  request: RuntimeSetupRequest;
  disabled: boolean;
  startDisabled: boolean;
  signedIn: boolean;
  started: (requested: boolean) => void;
  children: ReactNode;
}) => (
  <>
    {error ? (
      <div role="alert" className="form-error">
        <p>{error}</p>
        <Button variant="outline" size="sm" disabled={disabled} onClick={retry}>
          Retry sign-in methods
        </Button>
      </div>
    ) : null}
    {findingMethods ? (
      <output className="quiet">Finding sign-in methods…</output>
    ) : (
      <AuthStart
        auth={auth}
        methods={methods}
        request={request}
        disabled={startDisabled}
        signedIn={signedIn}
        started={started}
      >
        {children}
      </AuthStart>
    )}
  </>
);
