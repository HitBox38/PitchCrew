import { expect, it } from 'vitest';
import type { DesktopUpdateState } from '@pitchcrew/core';
import { updateControl } from '../helpers.ts';

const available: DesktopUpdateState = {
  enabled: true,
  currentVersion: '0.2.0',
  status: 'available',
  availableVersion: '0.3.0',
  downloadedVersion: null,
  downloadPercent: null,
  checkedAt: null,
  message: 'Version 0.3.0 is ready to download.',
};

it('keeps the update button busy with a percentage while a download is checked and prepared', () => {
  for (const [status, label] of [
    ['downloading', 'Downloading… 40%'],
    ['verifying', 'Checking download… 40%'],
    ['staging', 'Preparing update… 40%'],
  ] as const) {
    const control = updateControl(
      null,
      { ...available, status, downloadPercent: 40 },
      '0.3.0',
      false,
    );
    expect(control).toMatchObject({
      visible: true,
      busy: true,
      disabled: true,
      label,
      progress: 40,
    });
  }
  const ready = { ...available, status: 'downloaded' as const, downloadedVersion: '0.3.0' };
  expect(updateControl(null, ready, null, false)).toMatchObject({
    busy: false,
    label: 'Restart to update',
    progress: null,
  });
});
