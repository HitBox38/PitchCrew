import { describe, expect, it, vi } from 'vitest';

describe('operational HTTP hook', () => {
  it('keeps the existing 400 response and records only a fixed HTTP code', async () => {
    const { setup, cleanup } = await import('../../../test/helpers/daemon.ts');
    const { daemon, request } = await setup();
    const record = vi.spyOn(daemon.service.diagnostics!, 'record');
    try {
      const { response, result } = await request<{ error: string }>('/cards', 'POST', {
        company: 'Fictional',
      });
      expect(response.status).toBe(400);
      expect(result.error).toBeTruthy();
      expect(record).toHaveBeenCalledWith('operational_log', {
        code: 'http_request_failed',
        area: 'http',
        http_status: 400,
        failure_category: 'validation',
      });
      expect(JSON.stringify(record.mock.calls)).not.toContain('Fictional');
      vi.spyOn(daemon.service, 'snapshot').mockRejectedValueOnce(
        Object.assign(new Error('private upstream failure'), {
          statusCode: 503,
          code: 'ETIMEDOUT',
        }),
      );
      expect((await request('/snapshot')).response.status).toBe(503);
      expect(record).toHaveBeenCalledWith('operational_log', {
        code: 'http_request_failed',
        area: 'http',
        http_status: 503,
        failure_category: 'timeout',
      });
      expect(JSON.stringify(record.mock.calls)).not.toContain('private upstream');
    } finally {
      await cleanup();
    }
  });
});
