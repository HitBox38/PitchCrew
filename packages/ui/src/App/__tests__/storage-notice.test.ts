import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/api.ts';
import { workspaceToasts } from '@/Notifications/toasts.ts';
import { showStorageNotice } from '../hooks/useStorageNotice.ts';

vi.mock('@/api.ts', () => ({ api: vi.fn() }));
afterEach(() => vi.clearAllMocks());

it('shows a waiting storage notice once and acknowledges it', async () => {
  const add = vi.spyOn(workspaceToasts, 'add').mockImplementation(() => '');
  const message = 'Board compacted: 9 MB → 2 MB.';
  vi.mocked(api).mockResolvedValueOnce({ notice: { message } }).mockResolvedValueOnce({});
  await showStorageNotice();
  expect(add).toHaveBeenCalledWith(expect.objectContaining({ title: message, type: 'info' }));
  expect(api).toHaveBeenNthCalledWith(1, '/storage-notice');
  expect(api).toHaveBeenNthCalledWith(2, '/storage-notice/ack', 'POST');
});

it('shows nothing and acknowledges nothing when no notice waits', async () => {
  const add = vi.spyOn(workspaceToasts, 'add').mockImplementation(() => '');
  vi.mocked(api).mockResolvedValueOnce({ notice: null });
  await showStorageNotice();
  expect(add).not.toHaveBeenCalled();
  expect(api).toHaveBeenCalledTimes(1);
});
