import type { PostHog } from 'posthog-js';
import { isUsageEvent } from './helpers.ts';

type SdkSender = Pick<PostHog, '_send_request' | '_send_retriable_request'>;

export const createSdkTransport = (allowed: {
  usage: () => boolean;
  diagnostics: () => boolean;
  replay: () => boolean;
}) => {
  const requests = {
    usage: new AbortController(),
    diagnostics: new AbortController(),
    replay: new AbortController(),
  };
  const purposes = ['usage', 'diagnostics', 'replay'] as const;
  return {
    abort: (all = false) => {
      for (const purpose of purposes) {
        if (!all && allowed[purpose]()) continue;
        requests[purpose].abort();
        requests[purpose] = new AbortController();
      }
    },
    install: (sdk: Partial<SdkSender>) => {
      if (!sdk._send_request || !sdk._send_retriable_request) return;
      const send = sdk._send_request.bind(sdk);
      // The SDK retry queue keeps serialized events and bypasses before_send on later attempts.
      sdk._send_retriable_request = (request) => {
        const event = !Array.isArray(request.data) && request.data?.event;
        if (typeof event !== 'string') return;
        const purpose =
          event === '$snapshot' ? 'replay' : isUsageEvent(event) ? 'usage' : 'diagnostics';
        if (!allowed[purpose]()) return;
        const fetchOptions: RequestInit = {
          signal: AbortSignal.any([requests[purpose].signal, AbortSignal.timeout(5000)]),
          cache: 'no-store',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          keepalive: false,
        };
        send({ ...request, transport: 'fetch', fetchOptions });
      };
    },
  };
};
