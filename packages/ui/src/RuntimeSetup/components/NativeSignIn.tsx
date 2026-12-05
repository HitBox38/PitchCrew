import { useEffect, useRef, type ReactNode } from 'react';
import type { RuntimeAuthState } from '@pitchcrew/core';
import type { RuntimeSetupRequest } from '../types.ts';
import { WaitingSignIn } from './WaitingSignIn.tsx';
import { useSignInFocus } from '../hooks/useSignInFocus.ts';
import { useAuthMethods } from '../hooks/useAuthMethods.ts';
import { NativeSignInIdle } from './NativeSignInIdle.tsx';
import {
  canDiscoverAuthMethods,
  nativeSignInState,
  openAuthUrlIfRequested,
} from '../presentation.ts';

export const NativeSignIn = ({
  auth,
  request,
  working,
  disabled,
  signedIn,
  visible,
  children,
  revision,
  methodsSettled,
}: {
  auth: RuntimeAuthState;
  request: RuntimeSetupRequest;
  working: boolean;
  disabled: boolean;
  signedIn: boolean;
  visible: boolean;
  children: ReactNode;
  revision: number;
  methodsSettled: () => void;
}) => {
  const requested = useRef(false);
  const discovered = useAuthMethods(
    auth.runtime,
    canDiscoverAuthMethods(auth, visible),
    revision,
    methodsSettled,
  );
  const state = nativeSignInState({
    auth,
    discoveredMethods: discovered.methods,
    loading: discovered.loading,
    visible,
    working,
    disabled,
    signedIn,
  });
  useSignInFocus(state.signing, state.focusReady, 'runtime-auth-start');
  useEffect(() => {
    openAuthUrlIfRequested(requested, auth.url, auth.interaction);
  }, [auth.url, auth.interaction]);
  return (
    <>
      {auth.configurationError ? (
        <p role="alert" className="settings-callout runtime-model-notice">
          {auth.configurationError}
        </p>
      ) : null}
      {state.notice ? (
        <output aria-live="polite" className={state.notice.failed ? 'form-error' : 'quiet'}>
          {state.notice.text}
        </output>
      ) : null}
      {state.signing ? (
        <WaitingSignIn auth={auth} request={request} working={working} visible={visible} />
      ) : (
        <NativeSignInIdle
          auth={auth}
          methods={state.methods}
          error={discovered.error}
          findingMethods={state.findingMethods}
          retry={discovered.retry}
          request={request}
          disabled={disabled}
          startDisabled={state.startDisabled}
          signedIn={signedIn}
          started={(value) => {
            requested.current = value;
          }}
        >
          {children}
        </NativeSignInIdle>
      )}
    </>
  );
};
