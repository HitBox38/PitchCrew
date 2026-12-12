import { afterEach, expect, it, vi } from 'vitest';

const { init, capture, detector } = vi.hoisted(() => ({
  init: vi.fn(),
  capture: vi.fn(),
  detector: vi.fn(),
}));

vi.mock('posthog-js/no-external', () => ({
  PostHog: class {
    init = init;
    capture = capture;
    set_config = vi.fn();
    opt_in_capturing = vi.fn();
  },
}));
vi.mock('posthog-js/dist/dead-clicks-autocapture', () => {
  detector();
  throw new Error('Optional detector chunk unavailable');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.resetModules();
});

const start = async (optedOut: boolean) => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_VERCEL_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_TOKEN', 'phc_fixture_landing');
  vi.stubEnv('NEXT_PUBLIC_POSTHOG_HOST', '/relay');
  vi.stubGlobal('navigator', { doNotTrack: null });
  vi.stubGlobal('window', {
    location: { pathname: '/' },
    localStorage: {
      getItem: () => (optedOut ? 'off' : null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
    },
  });
  await import('../../instrumentation-client');
  await vi.dynamicImportSettled();
};

it('respects an existing opt-out before importing either analytics module', async () => {
  await start(true);
  expect(detector).not.toHaveBeenCalled();
  expect(init).not.toHaveBeenCalled();
  expect(capture).not.toHaveBeenCalled();
});

it('starts before hydration even when the dead-click detector fails', async () => {
  await start(false);
  expect(detector).toHaveBeenCalledOnce();
  expect(init).toHaveBeenCalledOnce();
  expect(capture.mock.calls.map(([name]) => name)).toEqual(['$pageview', 'landing_page_viewed']);
  const { analytics } = await import('../client');
  await analytics.setEnabled(true);
  expect(capture).toHaveBeenCalledTimes(2);
});
