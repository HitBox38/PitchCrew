import type { PostHog, PostHogConfig } from 'posthog-js';
import type { Installer } from '../Downloads/types';
import { analyticsConfig, analyticsConfigured } from './config';
import { analyticsPreference, sanitizeEvent } from './helpers';
import { analyticsContext } from './context';
import { heatmapConfig } from './heatmaps';

export const createAnalytics = (load: () => Promise<Sdk>, allowed = () => true) => {
  let sdk: Sdk | undefined;
  let loading: Promise<Sdk> | undefined;
  let initialized = false;
  let enabled = false;
  let generation = 0;
  let pageCaptured = false;
  let nativePageCaptured = false;
  // Only the four allowlisted numeric measurements may arrive during the SDK import.
  let pendingVitals: Record<string, number> | undefined;
  const captureWebVital = (metric: { name: string; value: number }) => {
    if ((!enabled && !pendingVitals) || !allowed()) return;
    const event = sanitizeEvent({
      event: '$web_vitals',
      properties: { [`$web_vitals_${metric.name}_value`]: metric.value },
    });
    if (!event) return;
    if (pendingVitals) {
      pendingVitals[metric.name] = metric.value;
      return;
    }
    try {
      sdk?.capture(event.event, event.properties);
    } catch {
      /* Performance reporting never affects the page. */
    }
  };
  return {
    setEnabled: async (next: boolean) => {
      if (next && enabled && allowed()) return;
      const current = ++generation;
      enabled = false;
      if (!next || !allowed()) {
        pendingVitals = undefined;
        nativePageCaptured = false;
        try {
          sdk?.opt_out_capturing();
          sdk?.set_config({ disable_persistence: true, capture_heatmaps: false, rageclick: false });
          sdk?.heatmaps?.getAndClearBuffer();
        } catch {
          /* Best effort. */
        }
        return;
      }
      try {
        pendingVitals ??= {};
        loading ??= load();
        const loaded = await loading;
        if (current !== generation) return;
        const vitals = pendingVitals;
        pendingVitals = undefined;
        if (!allowed()) return;
        sdk = loaded;
        if (!initialized) {
          const send = sdk._send_request?.bind(sdk);
          if (send) {
            // SDK retries reuse the serialized event without running before_send again.
            sdk._send_retriable_request = (request, transport) => {
              if (enabled && allowed() && typeof fetch === 'function')
                send({ ...request, transport: transport ?? request.transport });
            };
          }
          sdk.init(analyticsConfig.token, {
            ...sdkConfig,
            api_host: analyticsConfig.host,
            ui_host: 'https://eu.posthog.com',
            before_send: (event) => {
              if (!enabled || !allowed()) return null;
              const clean = sanitizeEvent(event);
              if (!clean) return null;
              const { uuid, timestamp, event: name, properties } = clean;
              return { uuid, timestamp, event: name, properties };
            },
          });
          initialized = true;
        }
        sdk.set_config({
          persistence: 'localStorage',
          disable_persistence: false,
        });
        sdk.opt_in_capturing({ captureEventName: false });
        enabled = true;
        sdk.set_config(heatmapConfig);
        if (!nativePageCaptured) {
          sdk.capture('$pageview', analyticsContext);
          nativePageCaptured = true;
        }
        if (!pageCaptured) {
          sdk.capture('landing_page_viewed', analyticsContext);
          pageCaptured = true;
        }
        for (const [name, value] of Object.entries(vitals)) captureWebVital({ name, value });
      } catch {
        if (current !== generation) return;
        pendingVitals = undefined;
        enabled = false;
        loading = undefined;
      }
    },
    capturePageview: () => {
      if (!enabled || !sdk || !allowed()) return;
      try {
        sdk.capture('$pageview', analyticsContext);
      } catch {
        /* BFCache restoration never depends on analytics. */
      }
    },
    captureWebVital,
    capture: (installer: Installer) => {
      if (!enabled || !sdk || !allowed()) return;
      try {
        sdk.capture('landing_download_clicked', {
          installer: installer.id,
          destination: installer.filename ? 'installer' : 'releases',
          ...analyticsContext,
        });
      } catch {
        /* A download never depends on analytics. */
      }
    },
  };
};

export const captureDownload = (installer: Installer) => {
  analytics.capture(installer);
};

type Sdk = Pick<
  PostHog,
  'init' | 'capture' | 'set_config' | 'opt_in_capturing' | 'opt_out_capturing'
> &
  Partial<Pick<PostHog, '_send_request' | '_send_retriable_request'>> & {
    heatmaps?: Pick<NonNullable<PostHog['heatmaps']>, 'getAndClearBuffer'>;
  };

const privateFetchOptions: RequestInit = {
  cache: 'no-store',
  credentials: 'omit',
  referrerPolicy: 'no-referrer',
  redirect: 'error',
};

export const sdkConfig: Partial<PostHogConfig> = {
  autocapture: false,
  capture_pageview: false,
  capture_pageleave: true,
  save_referrer: false,
  save_campaign_params: false,
  respect_dnt: true,
  debug: false,
  disable_persistence: false,
  capture_dead_clicks: false,
  rageclick: heatmapConfig.rageclick,
  mask_all_text: true,
  mask_all_element_attributes: true,
  capture_heatmaps: false,
  disable_session_recording: true,
  disable_surveys: true,
  capture_exceptions: false,
  capture_performance: false,
  advanced_disable_flags: true,
  disable_external_dependency_loading: true,
  person_profiles: 'never',
  ip: false,
  persistence: 'localStorage',
  opt_out_persistence_by_default: true,
  request_batching: false,
  // Beacon attaches same-origin cookies and can forward the page's query to /relay.
  // The bundled SDK falls back to keepalive fetch for small unload events.
  disable_beacon: true,
  fetch_options: privateFetchOptions,
};

export const analytics = createAnalytics(
  async () => {
    const [{ PostHog }] = await Promise.all([
      import('posthog-js/no-external'),
      // A failed optional detector must not disable visits or ordinary heatmaps.
      import('posthog-js/dist/dead-clicks-autocapture').catch(() => undefined),
    ]);
    return new PostHog();
  },
  () => analyticsConfigured() && window.location.pathname === '/' && analyticsPreference.allowed(),
);
