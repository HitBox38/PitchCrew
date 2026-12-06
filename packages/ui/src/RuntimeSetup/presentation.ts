import type {
  RuntimeAuthMethod,
  RuntimeAuthState,
  RuntimeInfo,
  RuntimeMaintenanceState,
  RuntimeSetupInfo,
  RuntimeUpdateInfo,
} from '@pitchcrew/core';
import { authInProgress, installInProgress } from './helpers.ts';
import type { RuntimeSetupRequest } from './types.ts';

export const authStartState = (
  auth: RuntimeAuthState,
  methods: RuntimeAuthMethod[],
  choice: string,
  signedIn: boolean,
) => {
  const method = methods.find((entry) => entry.id === choice) ?? methods[0];
  const supported = !!method && method.kind !== 'external';
  const scopeNote =
    auth.credentialScope === 'workspace'
      ? 'This sign-in belongs to this Pitchcrew workspace.'
      : 'Signing in can change the account used by this CLI outside Pitchcrew.';
  const startVariant =
    signedIn || auth.stage === 'completed' ? ('outline' as const) : ('default' as const);
  const retrying = auth.stage === 'failed' || auth.stage === 'cancelled';
  const startLabel = !method
    ? ''
    : retrying
      ? 'Retry sign-in'
      : signedIn
        ? 'Use a different account'
        : method.label;
  return {
    selectedId: method?.id ?? '',
    startMethodId: supported ? method.id : null,
    supported,
    scopeNote,
    startVariant,
    startLabel,
  };
};

export const startAuthMethod = (
  request: RuntimeSetupRequest,
  methodId: string,
  started: (requested: boolean) => void,
) => {
  started(true);
  void request('/auth/start', { methodId })
    .then((ok) => {
      if (!ok) started(false);
    })
    .catch(() => {
      started(false);
    });
};

export const canDiscoverAuthMethods = (auth: RuntimeAuthState, visible: boolean) =>
  visible && !auth.configurationError;

export const openAuthUrlIfRequested = (
  requested: { current: boolean },
  url: RuntimeAuthState['url'],
  interaction: RuntimeAuthState['interaction'],
) => {
  if (
    !url ||
    !requested.current ||
    !window.pitchcrewBrowser ||
    (interaction?.type === 'browser' && interaction.requiresConsent)
  )
    return;
  requested.current = false;
  window.open(url, '_blank', 'noopener,noreferrer');
};

export const authStatusNotice = (auth: RuntimeAuthState, signedIn: boolean) => {
  if (auth.stage === 'idle') return null;
  const text =
    auth.stage === 'succeeded' && auth.operation !== 'logout'
      ? signedIn
        ? 'Your current CLI account is connected.'
        : 'The previous sign-in finished. Recheck the current CLI account or sign in again.'
      : auth.detail;
  return { failed: auth.stage === 'failed', text };
};

export const nativeSignInState = ({
  auth,
  discoveredMethods,
  loading,
  visible,
  working,
  disabled,
  signedIn,
}: {
  auth: RuntimeAuthState;
  discoveredMethods: RuntimeAuthMethod[] | null;
  loading: boolean;
  visible: boolean;
  working: boolean;
  disabled: boolean;
  signedIn: boolean;
}) => ({
  signing: authInProgress(auth),
  methods: discoveredMethods ?? auth.methods ?? [],
  findingMethods: loading && !auth.methods,
  focusReady: visible && !working && !disabled,
  startDisabled: disabled || working || !!auth.configurationError,
  notice: authStatusNotice(auth, signedIn),
});

export const runtimeInstallationState = ({
  runtime,
  setup,
  update,
  working,
  active,
}: {
  runtime: RuntimeInfo;
  setup: RuntimeSetupInfo;
  update?: RuntimeUpdateInfo;
  working: boolean;
  active: boolean;
}) => {
  const installing = installInProgress(setup);
  const installed = runtime.configurationError?.installationAvailable ?? runtime.available;
  const updating = !!update?.operation && !update.operation.finishedAt;
  const disabled = working || active || updating || setup.busyReasons.length > 0;
  const statusHeading = installed
    ? 'Compatible installation found'
    : runtime.version
      ? 'This installation needs attention'
      : 'No installation found';
  const busySummary = setup.busyReasons.length && !active ? setup.busyReasons.join(' ') : null;
  const collapsePreviousOperation = !!setup.operation && installed && !!setup.operation.finishedAt;
  const installLabel =
    setup.operation?.stage === 'failed' || setup.operation?.stage === 'interrupted'
      ? 'Retry installation'
      : 'Install runtime';
  return {
    disabled,
    statusHeading,
    busySummary,
    collapsePreviousOperation,
    installLabel,
    canRecheck: !installing && !updating,
  };
};

export const runtimeSignInState = ({
  runtime,
  auth,
  authentication,
  working,
  active,
  busy,
  connectionDirty,
}: {
  runtime: RuntimeInfo;
  auth: RuntimeAuthState;
  authentication?: RuntimeMaintenanceState['authentication'];
  working: boolean;
  active: boolean;
  busy: boolean;
  connectionDirty: boolean;
}) => {
  const results = authentication?.filter((entry) => entry.runtime === runtime.id) ?? [];
  const signing = authInProgress(auth);
  const recovery = !!runtime.configurationError || !!auth.configurationError;
  const signedIn =
    !!results.length && results.every((entry) => entry.result.status === 'authenticated');
  const heading = recovery
    ? 'Recover authentication settings'
    : signedIn
      ? 'Your account is connected'
      : 'Connect your account';
  const summary = recovery
    ? 'Your installation is kept. Recover the saved settings below before signing in or starting work.'
    : 'Connect through a supported CLI sign-in method or save credentials for this runtime. Account checks do not generate an AI reply.';
  return {
    recovery,
    signedIn,
    heading,
    summary,
    showNativeSignIn: !recovery,
    nativeDisabled: working || active || busy || connectionDirty || !runtime.available,
    recheckVariant:
      auth.stage === 'completed' && !signedIn ? ('default' as const) : ('outline' as const),
    recheckDisabled: working || active || !runtime.available,
    showInstallNotice: !runtime.available && !recovery,
    showConnectionSettings: !signing,
    connectionBlocked: working || active || busy,
    showAccountDetails: !signing && !recovery,
  };
};

export const setupFooterState = ({
  section,
  ready,
  signedIn,
  working,
  loaded,
  secondary,
  recovery,
}: {
  section: string;
  ready: boolean;
  signedIn: boolean;
  working: boolean;
  loaded: boolean;
  secondary: boolean;
  recovery: boolean;
}) => {
  const step = section === 'installation' ? 1 : section === 'signin' ? 2 : 3;
  const status = working
    ? 'Saving runtime settings. Please wait…'
    : recovery
      ? 'Authentication settings need recovery'
      : `Step ${step} of 3`;
  if (recovery) {
    return {
      status,
      action: {
        variant: 'outline' as const,
        disabled: working,
        label: 'Close',
        nextSection: null,
      },
    };
  }
  if (section === 'models') {
    return {
      status,
      action: {
        variant: secondary ? ('outline' as const) : ('default' as const),
        disabled: working,
        label: 'Done',
        nextSection: null,
      },
    };
  }
  const nextSection = section === 'installation' ? 'signin' : 'models';
  const label =
    section === 'installation'
      ? 'Continue to sign-in'
      : signedIn
        ? 'View models'
        : 'Skip to models';
  return {
    status,
    action: {
      variant: section === 'signin' && !signedIn ? ('ghost' as const) : ('default' as const),
      disabled: working || !loaded || (section === 'installation' && !ready),
      label,
      nextSection,
    },
  };
};
