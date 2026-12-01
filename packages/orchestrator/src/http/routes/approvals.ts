import type { Approval, Card, ComputerApproval } from '@pitchcrew/core';
import { exportApprovalOptions } from '@pitchcrew/core';
import { artifactPages } from '@pitchcrew/packet';
import { resolveSubmission } from '@pitchcrew/mcp/computer';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { IdRoute } from '../types.ts';
import { CrewService } from '../../service.ts';
import { requestExportApproval } from '../../crew/export-approval.ts';

export const registerApprovalsRoutes = (app: FastifyInstance, service: CrewService) => {
  app.get<IdRoute>('/api/approvals/:id', async (req) => {
    const approval = service.board.get<Approval>('approval', req.params.id);
    return { approval, artifactPages: await artifactPages(approval.artifacts ?? []) };
  });
  app.get<IdRoute>('/api/computer-approvals/:id', (req) => ({
    approval: service.board.get<ComputerApproval>('computer_approval', req.params.id),
  }));
  app.post<IdRoute>('/api/cards/:id/approval', async (req, res) => {
    const options = exportApprovalOptions.parse(req.body ?? {});
    const card = service.board.get<Card>('card', req.params.id);
    const approval = await requestExportApproval(
      service,
      card,
      options.formats ?? [],
      options.layout,
    );
    res.status(201).send(approval);
  });
  app.post<IdRoute>('/api/submissions/:id/resolve', (req, res) => {
    const input = z
      .object({
        confirmed: z.boolean(),
        reason: z.string().trim().min(1).max(2000),
        external: z
          .object({
            url: z
              .url()
              .max(2000)
              .refine((value) => ['https:', 'http:'].includes(new URL(value).protocol)),
            evidence: z.string().trim().min(1).max(4000),
            verified: z.literal(true),
          })
          .strict()
          .optional(),
      })
      .parse(req.body);
    res.send(
      resolveSubmission(
        service.board,
        z.uuid().parse(req.params.id),
        input.confirmed,
        input.reason,
        input.external,
      ),
    );
  });
  app.post<IdRoute>('/api/approvals/:id/decide', (req, res) =>
    res.send(
      service.board.decideApproval(
        req.params.id,
        z.object({ approved: z.boolean() }).parse(req.body).approved,
      ),
    ),
  );
  // Where a waiting browser request's element sits, so the panel can ring it on the live page.
  app.get<IdRoute>('/api/computer-approvals/:id/target', (req) => ({
    bounds: service.computer.target(z.uuid().parse(req.params.id)),
  }));
  app.post<IdRoute>('/api/computer-approvals/:id/decide', (req, res) =>
    res.send(
      service.computer.decide(
        z.uuid().parse(req.params.id),
        z.object({ approved: z.boolean() }).parse(req.body).approved,
      ),
    ),
  );
  app.post<IdRoute>('/api/approvals/:id/complete', (req) =>
    service.completeSubmission(req.params.id, req.body),
  );
  app.post<IdRoute>('/api/approvals/:id/submit', async (req) =>
    service.startSubmission(req.params.id, req.body),
  );
  app.post<IdRoute>('/api/approvals/:id/export', async (req, res) =>
    res.send({ directory: await service.exportPacket(req.params.id) }),
  );
};
