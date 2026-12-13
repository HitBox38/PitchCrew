import {
  conversationHistory,
  findStoredEntity,
  searchConversationMessages,
} from '@pitchcrew/board';
import {
  roleIdSchema,
  runtimeIds,
  chatAttachmentLimits,
  type AgentTask,
  type ChatMessage,
} from '@pitchcrew/core';
import { readAttachment } from '../../crew/attachments/storage.ts';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IdRoute } from '../types.ts';
import { CrewService } from '../../service.ts';

export const registerCrewRoutes = (app: FastifyInstance, service: CrewService) => {
  app.get('/api/queue', () => service.queue());
  app.put('/api/queue/settings', (req) => service.configureQueue(req.body));
  app.post('/api/queue/actions', (req, res) => {
    const action = service.queueBoardAction(req.body, () =>
      res.header('x-pitchcrew-action-reused', '1'),
    );
    return res.status(202).send(action);
  });
  app.put<IdRoute>('/api/queue/:id', (req) => service.updateQueue(req.params.id, req.body));
  app.put<IdRoute>('/api/queue/requests/:id/order', (req) =>
    service.moveQueueRequest(
      req.params.id,
      z.object({ beforeId: z.uuid().nullable() }).parse(req.body).beforeId,
    ),
  );
  app.get('/api/tasks/content', (req, res) => {
    const { ids } = z
      .object({
        ids: z
          .string()
          .max(443)
          .transform((value) => value.split(','))
          .pipe(z.array(z.uuid()).min(1).max(12)),
      })
      .parse(req.query);
    const contents = ids.flatMap((id) => {
      const task = findStoredEntity<AgentTask>(service.board, 'task', id);
      return task ? [[id, task.content] as const] : [];
    });
    return res.header('Cache-Control', 'private, no-store').send(Object.fromEntries(contents));
  });
  app.post<IdRoute>('/api/user-input/:id/answer', (req, res) =>
    res.status(202).send(service.answerUserQuestion(req.params.id, req.body)),
  );
  app.post<IdRoute>('/api/user-input/:id/cancel', (req, res) =>
    res.send(service.cancelUserQuestion(req.params.id)),
  );
  app.post('/api/conversations', async (req, res) =>
    res.status(201).send(service.createConversation(req.body)),
  );
  app.post<IdRoute>('/api/conversations/:id/next-step', (req, res) =>
    res.send(service.createNextStep(req.params.id, req.body)),
  );
  app.put<IdRoute>('/api/conversations/:id', async (req, res) =>
    res.send(await service.updateConversation(req.params.id, req.body)),
  );
  app.delete<IdRoute>('/api/conversations/:id', (req, res) =>
    res.send(service.deleteConversation(req.params.id)),
  );
  app.get('/api/conversations/search', (req) => {
    const { q } = z.object({ q: z.string().max(500) }).parse(req.query);
    return { threads: searchConversationMessages(service.board, q) };
  });
  app.get<IdRoute>('/api/conversations/:id/history', (req) => {
    const thread = z.union([roleIdSchema, z.literal('crew'), z.uuid()]).parse(req.params.id);
    service.board.get('conversation', thread);
    const { anchor } = z.object({ anchor: z.string().max(200).optional() }).parse(req.query);
    return conversationHistory(service.board, thread, anchor);
  });
  app.post<IdRoute>(
    '/api/conversations/:id/messages',
    { bodyLimit: Math.ceil(chatAttachmentLimits.bytes / 3) * 4 + 64 * 1024 },
    async (req, res) => {
      const request = await service.sendConversation(req.params.id, req.body, () =>
        res.header('x-pitchcrew-action-reused', '1'),
      );
      return res.status(202).send(request);
    },
  );
  app.get<{ Params: { id: string; clientRequestId: string } }>(
    '/api/conversations/:id/messages/receipts/:clientRequestId',
    (req, res) =>
      res.header('Cache-Control', 'no-store').send({
        request: service.chatSubmissionReceipt(req.params.id, req.params.clientRequestId),
      }),
  );
  app.post<IdRoute>('/api/conversations/:id/delegate', async (req, res) =>
    res.status(202).send(await service.delegateConversation(req.params.id, req.body)),
  );
  app.post<IdRoute>('/api/conversations/:id/stop', (req, res) =>
    res.send(
      service.stopConversation(
        req.params.id,
        z.object({ roleId: roleIdSchema.optional() }).parse(req.body ?? {}).roleId,
      ),
    ),
  );
  app.post<IdRoute>('/api/conversations/:id/continue', (req, res) =>
    res.status(202).send(service.continueConversation(req.params.id)),
  );
  app.put<IdRoute>('/api/chat-requests/:id', (req, res) =>
    res.send(service.updateChatRequest(req.params.id, req.body)),
  );
  app.put<IdRoute>('/api/memories/:id', (req, res) =>
    res.send(service.editMemory(req.params.id, req.body)),
  );
  app.delete<IdRoute>('/api/memories/:id', (req, res) =>
    res.send(service.editMemory(req.params.id)),
  );
  app.post('/api/roles', async (req, res) =>
    res.status(201).send(await service.createRole(req.body)),
  );
  app.post<IdRoute>('/api/roles/:id/retire', async (req, res) =>
    res.send(await service.retireRole(roleIdSchema.parse(req.params.id))),
  );
  app.post<IdRoute>('/api/roles/:id/restore', async (req, res) =>
    res.send(await service.restoreRole(roleIdSchema.parse(req.params.id))),
  );
  app.put<IdRoute>('/api/roles/:id', async (req, res) =>
    res.send(await service.configureRole(roleIdSchema.parse(req.params.id), req.body)),
  );
  app.post<IdRoute>('/api/roles/:id/runtime-recommendation', async (req, res) =>
    res.send(await service.runtimeRecommendation(roleIdSchema.parse(req.params.id))),
  );
  // Default instruction updates are user decisions only; the agent gateway has no equivalent.
  app.post<IdRoute>('/api/roles/:id/instructions-update/adopt', async (req, res) =>
    res.send(await service.adoptDefaultInstructions(roleIdSchema.parse(req.params.id), req.body)),
  );
  app.post<IdRoute>('/api/roles/:id/instructions-update/dismiss', (req, res) =>
    res.send(service.dismissInstructionUpdate(roleIdSchema.parse(req.params.id), req.body)),
  );
  app.post<IdRoute>(
    '/api/roles/:id/chat',
    { bodyLimit: Math.ceil(chatAttachmentLimits.bytes / 3) * 4 + 64 * 1024 },
    async (req, res) =>
      res.status(202).send(await service.sendChat(roleIdSchema.parse(req.params.id), req.body)),
  );
  app.get<{ Params: { messageId: string; attachmentId: string } }>(
    '/api/chat/messages/:messageId/attachments/:attachmentId',
    async (req, res) => {
      const message = service.board.get<ChatMessage>(
        'message',
        z.uuid().parse(req.params.messageId),
      );
      const file = message.attachments?.find((item) => item.id === req.params.attachmentId);
      if (!file) return res.status(404).send({ error: 'Attachment not found.' });
      return res
        .header('Content-Type', 'application/octet-stream')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Cache-Control', 'no-store')
        .header(
          'Content-Disposition',
          `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16)}`)}`,
        )
        .send(await readAttachment(service.directory, file));
    },
  );
  app.post<IdRoute>('/api/proposals/:id/decide', async (req, res) =>
    res.send(
      await service.decideProposal(
        req.params.id,
        z.object({ approved: z.boolean() }).parse(req.body).approved,
      ),
    ),
  );
  app.post<IdRoute>('/api/pipeline-reviews/:id/followup', (req, res) =>
    res.send(
      service.updatePipelineReview({
        ...z.record(z.string(), z.unknown()).parse(req.body),
        reviewId: req.params.id,
      }),
    ),
  );
  app.post('/api/runtimes/detect', async (_req, res) => {
    await service.detect();
    await service.runtimeMaintenance.initializeAuthentication(true);
    await service.runtimeMaintenance.check(false);
    return res.send(service.runtimes);
  });
  app.post<IdRoute>('/api/runtimes/:id/models', async (req, res) => {
    const { refresh } = z.object({ refresh: z.boolean().default(false) }).parse(req.body ?? {});
    res.send(await service.runtimeModels(z.enum(runtimeIds).parse(req.params.id), refresh));
  });
};
