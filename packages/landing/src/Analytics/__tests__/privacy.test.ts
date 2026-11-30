import { describe, expect, it, vi } from 'vitest';
import { createAnalytics, sdkConfig } from '../client';
import {
  analyticsAllowed,
  createAnalyticsPreference,
  preferenceKey,
  sanitizeEvent,
} from '../helpers';
import { parseRelease } from '../../Downloads/helpers';
import { analyticsContext } from '../context';
import { publicLandingUrl } from '../heatmaps';

const installer = parseRelease(null).installers[0];
const makeSdk = () => ({
  init: vi.fn(),
  capture: vi.fn(),
  set_config: vi.fn(),
  opt_in_capturing: vi.fn(),
  opt_out_capturing: vi.fn(),
});

describe('landing analytics privacy', () => {
  it('drops unexpected events and removes URLs, referrers, personal text and arbitrary properties', () => {
    expect(sanitizeEvent({ event: '$autocapture', properties: {} })).toBeNull();
    const event = sanitizeEvent({
      event: 'landing_download_clicked',
      properties: {
        installer: 'linux-deb',
        destination: 'installer',
        platform: 'private text',
        $current_url: 'https://example.test/?private=value',
        $referrer: 'private',
        email: 'private',
      },
    });
    expect(event?.properties).toEqual({
      installer: 'linux-deb',
      platform: 'linux',
      destination: 'installer',
      $process_person_profile: false,
      $geoip_disable: true,
      ...analyticsContext,
      $host: 'pitch-crew.tomer-norman.dev',
      $lib_custom_api_host: 'https://pitch-crew.tomer-norman.dev/relay',
      $pathname: '/',
    });
    expect(
      sanitizeEvent({ event: 'landing_download_clicked', properties: { installer: 'custom' } }),
    ).toBeNull();
  });

  it('respects opt-out, Do Not Track and inaccessible preference storage', () => {
    const storage = { getItem: vi.fn(() => 'off') };
    expect(analyticsAllowed(storage, null)).toBe(false);
    expect(storage.getItem).toHaveBeenCalledWith(preferenceKey);
    storage.getItem.mockReturnValue('on');
    expect(analyticsAllowed(storage, '1')).toBe(false);
    expect(analyticsAllowed(storage, 'yes')).toBe(false);
    expect(analyticsAllowed(storage, null)).toBe(true);
    expect(
      analyticsAllowed(
        {
          getItem: () => {
            throw new Error('blocked');
          },
        },
        null,
      ),
    ).toBe(false);
  });

  it('keeps capture off when storage is readable but cannot save a preference', () => {
    const storage = {
      getItem: () => null,
      setItem: vi.fn(() => {
        throw new Error('storage is full');
      }),
      removeItem: vi.fn(),
    };
    const preference = createAnalyticsPreference(
      () => storage,
      () => null,
    );
    expect(preference.available()).toBe(false);
    expect(preference.allowed()).toBe(false);
    expect(storage.setItem).toHaveBeenCalledOnce();
  });

  it('honors opt-out in the current page if preference writes stop working', () => {
    const storage = { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() };
    const preference = createAnalyticsPreference(
      () => storage,
      () => null,
    );
    expect(preference.allowed()).toBe(true);
    storage.setItem.mockImplementation(() => {
      throw new Error('storage is full');
    });
    preference.set(false);
    expect(storage.setItem).toHaveBeenLastCalledWith(preferenceKey, 'off');
    expect(preference.allowed()).toBe(false);
  });

  it('rejects replay snapshots even when website analytics is enabled', async () => {
    const sdk = makeSdk();
    const analytics = createAnalytics(async () => sdk);
    await analytics.setEnabled(true);
    const config = sdk.init.mock.calls[0][1];
    expect(config.disable_session_recording).toBe(true);
    expect(
      config.before_send({
        event: '$snapshot',
        properties: { $snapshot_data: [{ type: 0, timestamp: 1900000000000 }] },
      }),
    ).toBeNull();
  });

  it('sends only the event envelope and properties needed for anonymous ingestion', async () => {
    const sdk = makeSdk();
    const analytics = createAnalytics(async () => sdk);
    await analytics.setEnabled(true);
    const { before_send: beforeSend } = sdk.init.mock.calls[0][1];
    const envelope = {
      event: '$pageview',
      uuid: '019a019a-019a-7000-8000-019a019a019a',
      timestamp: new Date(1900000000000),
    };
    expect(
      beforeSend({
        ...envelope,
        properties: { $set: { email: 'private' }, $current_url: 'private' },
        $set: { email: 'private' },
        $set_once: { name: 'private' },
        $unset: ['private'],
      }),
    ).toEqual({
      ...envelope,
      properties: {
        ...analyticsContext,
        $process_person_profile: false,
        $geoip_disable: true,
        $host: 'pitch-crew.tomer-norman.dev',
        $lib_custom_api_host: `${publicLandingUrl}relay`,
        $current_url: publicLandingUrl,
        $pathname: '/',
      },
    });
  });

  it('does not initialize a pending SDK when the user opts out during import', async () => {
    const sdk = makeSdk();
    let resolve!: (value: typeof sdk) => void;
    const analytics = createAnalytics(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const pending = analytics.setEnabled(true);
    await analytics.setEnabled(false);
    resolve(sdk);
    await pending;
    analytics.capture(installer);
    expect(sdk.init).not.toHaveBeenCalled();
    expect(sdk.capture).not.toHaveBeenCalled();
  });

  it('counts a page only once and immediately drops download events after opt-out', async () => {
    const sdk = makeSdk();
    const analytics = createAnalytics(async () => sdk);
    await analytics.setEnabled(true);
    await analytics.setEnabled(true);
    expect(sdk.capture).toHaveBeenCalledTimes(2);
    analytics.capture(installer);
    expect(sdk.capture).toHaveBeenCalledWith('landing_download_clicked', {
      installer: 'mac-arm64',
      destination: 'releases',
      ...analyticsContext,
    });
    await analytics.setEnabled(false);
    analytics.capture(installer);
    expect(sdk.capture).toHaveBeenCalledTimes(3);
    const config = sdk.init.mock.calls[0][1];
    expect(config.before_send({ event: 'landing_page_viewed', properties: {} })).toBeNull();
  });

  it('sends both landing events through the privacy boundary to the configured project', async () => {
    const captured: { event: string; properties: Record<string, unknown> }[] = [];
    let beforeSend!: (event: {
      event: string;
      properties: Record<string, unknown>;
    }) => (typeof captured)[number] | null;
    const sdk = makeSdk();
    sdk.init.mockImplementation((_token, config) => {
      beforeSend = config.before_send;
    });
    sdk.capture.mockImplementation((event, properties = {}) => {
      const clean = beforeSend({
        event,
        properties: { ...properties, $current_url: 'private', $referrer: 'private' },
      });
      if (clean) captured.push(clean);
    });
    const analytics = createAnalytics(async () => sdk);
    await analytics.setEnabled(true);
    analytics.capture(installer);
    expect(captured).toEqual([
      {
        event: '$pageview',
        properties: {
          ...analyticsContext,
          $process_person_profile: false,
          $geoip_disable: true,
          $host: 'pitch-crew.tomer-norman.dev',
          $lib_custom_api_host: 'https://pitch-crew.tomer-norman.dev/relay',
          $pathname: '/',
          $current_url: publicLandingUrl,
        },
      },
      {
        event: 'landing_page_viewed',
        properties: {
          ...analyticsContext,
          $process_person_profile: false,
          $geoip_disable: true,
          $host: 'pitch-crew.tomer-norman.dev',
          $lib_custom_api_host: 'https://pitch-crew.tomer-norman.dev/relay',
          $pathname: '/',
        },
      },
      {
        event: 'landing_download_clicked',
        properties: {
          ...analyticsContext,
          $process_person_profile: false,
          $geoip_disable: true,
          installer: installer.id,
          platform: installer.platform,
          destination: 'releases',
          $host: 'pitch-crew.tomer-norman.dev',
          $lib_custom_api_host: 'https://pitch-crew.tomer-norman.dev/relay',
          $pathname: '/',
        },
      },
    ]);
    await analytics.setEnabled(false);
    analytics.capture(installer);
    expect(captured).toHaveLength(3);
  });

  it('contains failures and does not queue disabled or failed events', async () => {
    const analytics = createAnalytics(async () => {
      throw new Error('SDK unavailable');
    });
    await expect(analytics.setEnabled(true)).resolves.toBeUndefined();
    expect(() => analytics.capture(installer)).not.toThrow();
    expect(sdkConfig).toMatchObject({
      autocapture: false,
      disable_session_recording: true,
      person_profiles: 'never',
      persistence: 'localStorage',
    });
  });
});
