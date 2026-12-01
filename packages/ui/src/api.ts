import { analytics } from './Analytics/client.ts';
import { beginActionObservation } from './Analytics/consent.ts';
import { actionEvent } from './Analytics/helpers.ts';
import { apiErrorAction, reportErrorDiagnostic } from './Analytics/error-tracking.ts';
import type { ErrorCategory } from './Analytics/error-sanitizer.ts';
import { beginApiMetric } from './Analytics/metrics/runtime.ts';
import { ApiHttpError } from './api-errors.ts';
import { sessionFetch } from './session.ts';
import { workspaceDeltaHeader } from '@pitchcrew/core/workspace-delta';

export { ApiHttpError } from './api-errors.ts';

export interface ConditionalRequest {
  etag: string | null;
  updateEtag: (etag: string | null) => void;
  workspaceDelta?: true;
}

export const api = (async <T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
  conditional?: ConditionalRequest,
): Promise<T | undefined> => {
  const tracked = actionEvent(path, method, body);
  const observation = tracked ? beginActionObservation() : undefined;
  const finishMetric = beginApiMetric(path, method, body);
  let result: 'success' | 'http_error' | 'network_error' | 'invalid_response' | 'aborted' =
    'network_error';
  let category: ErrorCategory | undefined = 'request_network';
  let httpStatus: number | undefined;
  try {
    const response = await sessionFetch(`/api${path}`, {
      method,
      signal,
      ...(conditional ? ({ cache: 'no-store' } as const) : {}),
      headers: {
        ...(conditional?.etag ? { 'if-none-match': conditional.etag } : {}),
        ...(conditional?.workspaceDelta ? { [workspaceDeltaHeader]: '1' } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    httpStatus = response.status;
    if (response.status === 304 && conditional) {
      conditional.updateEtag(response.headers.get('etag'));
      result = 'success';
      return undefined;
    }
    result = response.ok ? 'invalid_response' : 'http_error';
    category =
      response.status >= 500 ? 'request_server' : response.ok ? 'request_response' : undefined;
    let data: unknown;
    try {
      data = await response.json();
    } catch (error) {
      if (response.ok) throw error;
      throw new ApiHttpError(response.status, undefined, { cause: error });
    }
    if (!response.ok)
      throw new ApiHttpError(
        response.status,
        data !== null &&
          typeof data === 'object' &&
          'error' in data &&
          typeof data.error === 'string'
          ? data.error
          : undefined,
        { body: data },
      );
    if (
      tracked &&
      !tracked.observedByBackend &&
      observation?.usage() &&
      response.headers.get('x-pitchcrew-action-reused') !== '1'
    )
      analytics.capture(tracked.event, tracked.properties);
    result = 'success';
    conditional?.updateEtag(response.headers.get('etag'));
    return data as T;
  } catch (error) {
    const aborted = signal?.aborted || (error instanceof Error && error.name === 'AbortError');
    if (aborted) result = 'aborted';
    const action = apiErrorAction(tracked?.event);
    if (action && category && !aborted && observation?.diagnostics())
      reportErrorDiagnostic('api_action', error, category, action);
    throw error;
  } finally {
    finishMetric(result, httpStatus);
  }
}) as {
  <T>(path: string, method?: string, body?: unknown, signal?: AbortSignal): Promise<T>;
  <T>(
    path: string,
    method: string,
    body: unknown,
    signal: AbortSignal | undefined,
    conditional: ConditionalRequest,
  ): Promise<T | undefined>;
};
