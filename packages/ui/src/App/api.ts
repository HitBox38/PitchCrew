import { api } from '@/api.ts';

interface StorageNoticeResponse {
  notice: { message: string } | null;
}

/** The one-time notice after a board migration, until it is acknowledged. */
export const loadStorageNotice = () => api<StorageNoticeResponse>('/storage-notice');

export const acknowledgeStorageNotice = () => api('/storage-notice/ack', 'POST');
