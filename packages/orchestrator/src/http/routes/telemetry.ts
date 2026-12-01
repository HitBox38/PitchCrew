import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { createTelemetryBuffer } from '../../telemetry/buffer.ts';

/** Inherits the daemon's Host, Origin and UI-session hooks; agent capabilities cannot read this route. */
export const registerTelemetryRoutes = (
  app: FastifyInstance,
  buffer: ReturnType<typeof createTelemetryBuffer>,
  path = '/api/telemetry/observations',
) => {
  app.get(path, (request, reply) => {
    const { after } = z
      .object({ after: z.coerce.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional() })
      .strict()
      .parse(request.query);
    return reply.header('Cache-Control', 'no-store').send(buffer.read(after));
  });
};
