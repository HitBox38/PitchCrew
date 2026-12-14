import type { FastifyInstance } from 'fastify';
import { runtimeIds } from '@pitchcrew/core';
import { z } from 'zod';
import type { CrewService } from '../../service.ts';
import type { IdRoute } from '../types.ts';

/** Loopback user session only. Not exposed through the agent gateway. */
export const registerRuntimeMaintenanceRoutes = (app: FastifyInstance, service: CrewService) => {
  app.get('/api/runtimes/maintenance', () => service.runtimeMaintenance.current());
  app.post('/api/runtimes/updates/check', async (req) => {
    const { automatic } = z
      .object({ automatic: z.boolean().default(false) })
      .strict()
      .parse(req.body ?? {});
    return service.runtimeMaintenance.check(automatic);
  });
  app.put('/api/runtimes/updates/preferences', (req) =>
    service.runtimeMaintenance.configure(
      z.object({ automatic: z.boolean() }).strict().parse(req.body).automatic,
    ),
  );
  app.post<IdRoute>('/api/runtimes/:id/update', (req, res) => {
    z.object({})
      .strict()
      .parse(req.body ?? {});
    const id = z.enum(runtimeIds).parse(req.params.id);
    return res.code(202).send(service.runtimeMaintenance.startUpdate(id));
  });
  app.post<IdRoute>('/api/runtimes/:id/limit/clear', async (req) => {
    const id = z.enum(runtimeIds).parse(req.params.id);
    z.object({})
      .strict()
      .parse(req.body ?? {});
    service.runtimeMaintenance.clearLimit(id);
    await service.tickRoutines();
    return { ok: true };
  });
  app.post<IdRoute>('/api/runtimes/:id/recheck', async (req) => {
    const id = z.enum(runtimeIds).parse(req.params.id);
    const { model } = z
      .object({ model: z.string().max(300).default('') })
      .strict()
      .parse(req.body ?? {});
    if (!service.runtimes.some((runtime) => runtime.id === id))
      throw new Error('This runtime is unavailable.');
    const manager = service.runtimeMaintenance;
    const limit = manager.limit(id);
    await service.detect();
    if (
      limit?.resetAt === null &&
      !manager.isUpdating(id) &&
      service.runtimes.some(
        (runtime) => runtime.id === id && runtime.available && !runtime.checking,
      )
    ) {
      // The ordinary launch guard stops before probing a held runtime. An explicit, successful
      // recheck allows one retry, provided no newer failure arrived during the probe.
      const auth = await manager.authenticate({ runtime: id, model }, true);
      if (auth.status === 'authenticated' && manager.limit(id) === limit) {
        manager.clearLimit(id);
        await service.tickRoutines();
      }
    } else {
      await manager
        .guard({ runtime: id, model }, async () => {}, true)
        .catch((error: unknown) => {
          if (manager.isUpdating(id)) throw error;
        });
    }
    await manager.initializeAuthentication(true);
    return manager.current();
  });
};
