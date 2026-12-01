import { useAnalytics } from './hooks/useAnalytics.ts';
import { useBackendObservations } from './hooks/useBackendObservations.ts';
import { useFunnelObservations } from './hooks/useFunnelObservations.ts';
import { useDiagnosticLeadership } from './leadership.ts';

export const Analytics = () => {
  useAnalytics();
  useDiagnosticLeadership();
  useBackendObservations();
  useFunnelObservations();
  return null;
};
