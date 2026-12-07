import { documentStylePreviewInput, documentStyleSettings, type Card } from '@pitchcrew/core';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { previewDocumentStyle, saveDocumentStyle } from '../../crew/document-styles.ts';
import type { CrewService } from '../../service.ts';
import type { IdRoute } from '../types.ts';

export const registerDocumentStyleRoutes = (app: FastifyInstance, service: CrewService) => {
  app.post<IdRoute>('/api/cards/:id/document-preview', async (req, res) => {
    const { content, ...selection } = documentStylePreviewInput.parse(req.body);
    const card = service.board.get<Card>('card', z.uuid().parse(req.params.id));
    if (card.deletedAt) throw new Error('Job not found.');
    res
      .header('Cache-Control', 'no-store')
      .send(await previewDocumentStyle(service, card, selection, content));
  });
  app.put<IdRoute>('/api/cards/:id/document-style', (req) =>
    saveDocumentStyle(
      service.board,
      z.uuid().parse(req.params.id),
      documentStyleSettings.parse(req.body),
    ),
  );
};
