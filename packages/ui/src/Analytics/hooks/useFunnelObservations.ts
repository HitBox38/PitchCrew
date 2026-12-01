import { useEffect } from 'react';
import type { TelemetryBatch } from '@pitchcrew/core';
import { api } from '../../api.ts';
import { useDevicePreferences } from '../../lib/device-preferences.ts';
import { useAnalyticsConfig } from '../api.ts';
import { analytics } from '../client.ts';
import { onUsageConsentRevoked } from '../consent.ts';
import { createObservationRelay } from '../observations.ts';

export const useFunnelObservations = () => {
  const enabled = useDevicePreferences((state) => state.analytics);
  const configured = useAnalyticsConfig((state) => !!state.config);
  useEffect(() => {
    if (!enabled || !configured || !navigator.locks) return;
    const lock = new AbortController();
    let request = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const relay = createObservationRelay({
      allowed: () => !lock.signal.aborted && useDevicePreferences.getState().analytics,
      read: (after) =>
        api<TelemetryBatch>(
          `/telemetry/funnel${after === undefined ? '' : `?after=${after}`}`,
          'GET',
          undefined,
          request.signal,
        ),
      capture: (event, { observed_at_ms }) => {
        if (
          (event === 'workflow_started' || event === 'packet_exported') &&
          typeof observed_at_ms === 'number' &&
          Number.isSafeInteger(observed_at_ms) &&
          observed_at_ms > 0 &&
          observed_at_ms <= Date.now()
        )
          analytics.capture(event, undefined, new Date(observed_at_ms));
      },
    });
    const reset = () => {
      relay.reset();
      request.abort();
      request = new AbortController();
    };
    const stopConsent = onUsageConsentRevoked(reset);
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const poll = async () => {
      if (lock.signal.aborted) return;
      await relay.poll();
      if (!lock.signal.aborted) timer = setTimeout(poll, 2000);
    };
    void navigator.locks
      .request('pitchcrew-funnel-observer', { signal: lock.signal }, () => {
        void poll();
        return released;
      })
      .catch(() => {});
    return () => {
      lock.abort();
      stopConsent();
      reset();
      clearTimeout(timer);
      release();
    };
  }, [enabled, configured]);
};
