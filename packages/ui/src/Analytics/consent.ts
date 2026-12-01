import { useDevicePreferences } from '../lib/device-preferences.ts';

type Preferences = ReturnType<typeof useDevicePreferences.getState>;
const usageAllowed = (state: Preferences) => state.analytics;
const diagnosticsAllowed = (state: Preferences) => state.analytics && state.diagnostics;

export const onDiagnosticConsentRevoked = (reset: () => void) =>
  useDevicePreferences.subscribe((state, previous) => {
    if (!diagnosticsAllowed(state) && diagnosticsAllowed(previous)) reset();
  });

export const onUsageConsentRevoked = (reset: () => void) =>
  useDevicePreferences.subscribe((state, previous) => {
    if (!usageAllowed(state) && usageAllowed(previous)) reset();
  });

let usageRevision = 0;
let diagnosticRevision = 0;
onUsageConsentRevoked(() => usageRevision++);
onDiagnosticConsentRevoked(() => diagnosticRevision++);

/** API outcomes belong to the same consent period in which the request started. */
export const beginActionObservation = () => {
  const state = useDevicePreferences.getState();
  const usage = usageAllowed(state) ? usageRevision : undefined;
  const diagnostic = diagnosticsAllowed(state) ? diagnosticRevision : undefined;
  return {
    usage: () => usage === usageRevision,
    diagnostics: () => diagnostic === diagnosticRevision,
  };
};
