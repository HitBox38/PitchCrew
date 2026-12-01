import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { adapters } from '@pitchcrew/adapters';
import { deepReviewDetail, listDeepReviews } from '@pitchcrew/board';
import type { DeepReview } from '@pitchcrew/core';
import type { CrewService } from '../../service.ts';
import type { IdRoute } from '../types.ts';
export const registerDeepReviewRoutes = (app: FastifyInstance, service: CrewService) => {
  app.get('/api/deep-review-support', () => ({
    runtimes: service.runtimes.map((runtime) => ({
      ...runtime,
      reviewSubagents: adapters[runtime.id].reviewSubagents ?? null,
      applicationIsolation: adapters[runtime.id].applicationIsolation === true,
    })),
  }));
  app.post<IdRoute>('/api/cards/:id/deep-reviews', async (req, res) =>
    res
      .status(202)
      .send(await service.startDeepReview(z.uuid().parse(req.params.id), req.body ?? {})),
  );
  app.get<IdRoute>('/api/cards/:id/deep-reviews', (req) => {
    const id = z.uuid().parse(req.params.id);
    service.board.get('card', id);
    const { offset } = z
      .object({ offset: z.coerce.number().int().min(0).default(0) })
      .parse(req.query);
    return listDeepReviews(service.board, id, offset);
  });
  app.get<{ Params: { id: string; reviewId: string } }>(
    '/api/cards/:id/deep-reviews/:reviewId',
    (req) => {
      const id = z.uuid().parse(req.params.id);
      service.board.get('card', id);
      const report = service.board.get<DeepReview>(
        'deep_review',
        z.uuid().parse(req.params.reviewId),
      );
      if (report.cardId !== id) throw new Error('Review does not belong to this job.');
      const { offset } = z
        .object({ offset: z.coerce.number().int().min(0).default(0) })
        .parse(req.query);
      return deepReviewDetail(service.board, report, offset);
    },
  );
};
