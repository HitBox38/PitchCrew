import { acknowledgeStorageNotice, compactedDetail, storageNotice } from '@pitchcrew/board';
import type { FastifyInstance } from 'fastify';
import type { CrewService } from '../../service.ts';

/**
 * The one-time notice after a board migration, read once at app load and acknowledged once
 * shown. It lives in the migration record, so a service restart or another process's migration
 * still shows it once.
 */
export const registerStorageNoticeRoutes = (
  app: FastifyInstance,
  service: CrewService,
  directory: string,
) => {
  app.get('/api/storage-notice', () => {
    const notice = storageNotice(directory, service.board.db);
    return { notice: notice && { ...notice, message: compactedDetail(notice) } };
  });
  app.post('/api/storage-notice/ack', () => ({
    acknowledged: acknowledgeStorageNotice(service.board.db),
  }));
};
