import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../../api.ts';
import { useDevicePreferences } from '../../lib/device-preferences.ts';

const { capture, captureDiagnostic } = vi.hoisted(() => ({
  capture: vi.fn(),
  captureDiagnostic: vi.fn(),
}));
vi.mock('../client.ts', () => ({
  analytics: { capture, captureDiagnostic, diagnosticsEnabled: () => true },
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  useDevicePreferences.setState({ analytics: true, diagnostics: true });
});

const pendingResponse = () => {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((complete) => {
    resolve = complete;
  });
  return { promise, resolve };
};

it('drops responses for actions that started before or during a revoked usage preference', async () => {
  const first = pendingResponse();
  const second = pendingResponse();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise),
  );
  const before = api('/cards', 'POST', {});
  useDevicePreferences.setState({ analytics: false });
  const whileOff = api('/routines', 'POST', {});
  useDevicePreferences.setState({ analytics: true });
  first.resolve(new Response('{}', { status: 201 }));
  second.resolve(new Response('{}', { status: 201 }));
  await Promise.all([before, whileOff]);
  expect(capture).not.toHaveBeenCalled();
});

it('drops pending error diagnostics after diagnostic opt-out and still captures successful usage', async () => {
  const success = pendingResponse();
  const failure = pendingResponse();
  vi.stubGlobal(
    'fetch',
    vi.fn().mockReturnValueOnce(success.promise).mockReturnValueOnce(failure.promise),
  );
  const accepted = api('/cards', 'POST', {});
  const rejected = api('/profile', 'PUT', {});
  useDevicePreferences.setState({ diagnostics: false });
  useDevicePreferences.setState({ diagnostics: true });
  success.resolve(new Response('{}', { status: 201 }));
  failure.resolve(new Response('{}', { status: 500 }));
  await accepted;
  await expect(rejected).rejects.toThrow();
  expect(capture).toHaveBeenCalledExactlyOnceWith('job_created', undefined);
  expect(captureDiagnostic).not.toHaveBeenCalled();
});
