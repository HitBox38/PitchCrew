import { jobSourceRevision } from '@pitchcrew/board';
import {
  roleIdSchema,
  inspectedApplicationForm,
  applicationFormIsCurrent,
  type Card,
} from '@pitchcrew/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CrewService } from '../../service.ts';
import type { IdRoute } from '../types.ts';
import {
  applicationConfirmationInput,
  confirmApplicationContext,
} from '../../crew/application-context/confirmation.ts';
import { applicationSource } from '../../crew/application-context/source.ts';

export const registerApplicationContextRoutes = (app: FastifyInstance, service: CrewService) => {
  app.get<IdRoute>('/api/cards/:id/application-context', (req) => {
    const card = service.board.get<Card>('card', req.params.id);
    return {
      sourceRevision: jobSourceRevision(card),
      context: card.applicationContext ?? null,
      flagged: applicationSource(card).flagged,
      form: inspectedApplicationForm(card) ?? null,
      formCurrent: applicationFormIsCurrent(card),
      // The version this answer describes, so the job sheet can tell when it is out of date.
      updatedAt: card.updatedAt,
      // The job source revision saved with the card; null for a card written before blobs.
      storedRevision: card.sourceRevision ?? null,
      formAssessmentId: card.formAssessments?.at(-1)?.id ?? null,
    };
  });
  app.post<IdRoute>('/api/cards/:id/application-form/inspect', (req) =>
    service.inspectApplicationForm(
      req.params.id,
      z.object({ roleId: roleIdSchema }).strict().parse(req.body).roleId,
    ),
  );
  app.post<IdRoute>('/api/cards/:id/application-context/extract', (req) =>
    service.extractApplicationContext(
      req.params.id,
      z.object({ roleId: roleIdSchema }).strict().parse(req.body).roleId,
    ),
  );
  app.post<IdRoute>('/api/cards/:id/application-context/confirm', (req) => {
    return confirmApplicationContext(
      service.board,
      req.params.id,
      applicationConfirmationInput.parse(req.body),
    );
  });
  app.post<IdRoute>('/api/cards/:id/draft', (req) =>
    service.startApplicationDraft(
      req.params.id,
      z.object({ roleId: roleIdSchema }).strict().parse(req.body).roleId,
    ),
  );
};
