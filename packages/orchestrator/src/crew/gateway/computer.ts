import {
  manualControlWaitSchema,
  readFieldQuery,
  type Card,
  type Role,
  type Run,
} from '@pitchcrew/core';
import { jsonBytes, readValue, valueBytes } from './read-pages.ts';
import { findRun } from '@pitchcrew/board';
import { z } from 'zod';
import { briefDecision } from '../application-context/decision.ts';
import { submitterCard } from '../application-context/answer-view.ts';
import { effectiveBrowserMode } from '../browser-mode.ts';
import type { CrewContext, RunCapability } from '../types.ts';

export const computerAction = async (
  context: CrewContext,
  capability: RunCapability,
  token: string,
  action: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const authorize = (feature?: 'assessForms' | 'recordSubmissions') => {
    const run = context.board.get<Run>('run', capability.runId);
    const current = context.board.get<Role>('role', capability.roleId);
    if (
      !context.capabilities.has(token) ||
      context.controllers.get(capability.runId)?.signal.aborted ||
      context.closing ||
      run.status !== 'running' ||
      !current.enabled ||
      current.capabilities?.computerUse !== true ||
      (feature !== undefined && current.capabilities?.[feature] !== true)
    )
      throw new Error('Computer use is disabled or the run has ended.');
  };
  authorize();
  const active = context.board.get<Run>('run', capability.runId);
  const root = findRun(context.board, active.rootRunId ?? active.id);
  context.computer.bindBrowser({
    ...capability,
    threadId: active.threadId,
    taskId: root?.id ?? active.id,
    mode: effectiveBrowserMode(context, active),
  });
  if (action === 'computer_wait') {
    const manual = manualControlWaitSchema.safeParse(data.input);
    if (manual.success) {
      const deadline = Date.now() + manual.data.timeoutMs;
      // Observe ownership only. Never obtain a lease or inspect a private page.
      for (;;) {
        authorize();
        const session = context.computer.browsers.forRole(capability.runId);
        if (session.info.status !== 'open')
          throw new Error('Open the browser before waiting for manual control.');
        if (session.info.manual) return { matched: true, status: 'manual' };
        const remaining = deadline - Date.now();
        if (remaining <= 0) return { matched: false, timedOut: true };
        await new Promise((resolve) => setTimeout(resolve, Math.min(250, remaining)));
      }
    }
  }
  const deadline = Date.now() + 30_000;
  while (context.computer.browsers.forRun(capability.runId)?.info.manual && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    authorize();
  }
  if (context.computer.browsers.forRun(capability.runId)?.info.manual)
    return {
      status: 'manual',
      message:
        'The user has browser control. Call computer_inspect again to wait. Keep the run alive; do not inspect or act while the user controls it.',
    };
  if (action === 'assess_form' || action === 'capture_submission') {
    const current = context.board.get<Role>('role', capability.roleId);
    if (action === 'assess_form') {
      if (current.capabilities?.assessForms !== true)
        throw new Error('Form assessment is disabled.');
      const assessment = await context.computer.assess(capability, data.input, () =>
        authorize('assessForms'),
      );
      authorize();
      const card = context.board.get<Card>('card', assessment.cardId);
      const pending = briefDecision(card);
      const latest =
        capability.roleId === 'submitter' && !pending
          ? submitterCard(card).formAssessments?.at(-1)
          : undefined;
      const result = latest?.id === assessment.id ? latest : assessment;
      return {
        assessment:
          jsonBytes(result) <= valueBytes
            ? result
            : {
                id: result.id,
                cardId: result.cardId,
                fieldCount: result.fields.length,
                assessedCount: result.fields.filter((field) => field.assessed).length,
                blockerCount: result.blockers.length,
                uninspectedCount: result.uninspected.length,
                details: 'Read formAssessments on pitchcrew_get_card for the saved evidence.',
              },
        ...(pending
          ? {
              briefReview: 'required',
              instruction:
                'The latest assessment is in briefDecision.context on pitchcrew_get_card. In your final reply, direct the user to Brief and requirements to review and confirm it once, then end the turn. Any packet for the previous form needs a fresh review and export before managed submission.',
            }
          : {}),
      };
    }
    if (current.capabilities?.recordSubmissions !== true)
      throw new Error('Submission recording is disabled.');
    const input = z
      .object({ id: z.uuid(), evidence: z.string().min(1).max(2000) })
      .parse(data.input);
    const attempt = await context.computer.capture(capability, input.id, input.evidence, () =>
      authorize('recordSubmissions'),
    );
    authorize();
    return { attempt };
  }
  if (action === 'computer_tabs') {
    const result = await context.computer.tabs(capability.runId, data.input);
    authorize();
    return result;
  }
  if (action === 'computer_wait')
    return context.computer.wait(
      capability.runId,
      data.input,
      context.controllers.get(capability.runId)?.signal ?? new AbortController().signal,
      authorize,
    );
  if (action === 'computer_inspect') {
    const { includeImage, tabId, controlsOnly, cursor } = z
      .object({
        includeImage: z.boolean().default(false),
        tabId: z.string().min(1).max(100).optional(),
        controlsOnly: z.boolean().optional(),
        cursor: readFieldQuery.shape.cursor,
      })
      .parse(
        data.input === undefined
          ? data
          : { ...data, ...z.record(z.string(), z.unknown()).parse(data.input) },
      );
    const page = await context.computer.inspect(capability.runId, {
      includeImage: !controlsOnly && !cursor && includeImage,
      tabId,
      references: !cursor,
      // A continuation can fail its revision check. It must not replace the
      // inspected selector baseline with controls the agent never received.
      controlDelivery: cursor ? 'none' : controlsOnly ? 'firstPage' : 'inline',
    });
    authorize();
    if (controlsOnly || cursor)
      return {
        ...readValue(page.controls ?? [], 'controls', cursor),
        uninspected: page.uninspected,
      };
    return { page };
  }
  if (action === 'computer_request') {
    const input = z
      .object({ input: z.unknown(), reason: z.string().trim().min(1).max(2000) })
      .parse(data);
    if (
      input.input &&
      typeof input.input === 'object' &&
      (('purpose' in input.input && input.input.purpose === 'submission') ||
        ('submissionAttemptId' in input.input && !!input.input.submissionAttemptId)) &&
      context.board.get<Role>('role', capability.roleId).capabilities?.recordSubmissions !== true
    )
      throw new Error('Submission recording is disabled.');
    return { approval: await context.computer.request(capability, input.input, input.reason) };
  }
  const id = z.uuid().parse(data.approvalId);
  const approval = context.board.get<import('@pitchcrew/core').ComputerApproval>(
    'computer_approval',
    id,
  );
  if (
    (('purpose' in approval.action && approval.action.purpose === 'submission') ||
      ('submissionAttemptId' in approval.action && !!approval.action.submissionAttemptId)) &&
    context.board.get<Role>('role', capability.roleId).capabilities?.recordSubmissions !== true
  )
    throw new Error('Submission recording is disabled.');
  return context.computer.execute(
    capability.runId,
    id,
    context.controllers.get(capability.runId)?.signal ?? new AbortController().signal,
    () =>
      authorize(
        ('purpose' in approval.action && approval.action.purpose === 'submission') ||
          ('submissionAttemptId' in approval.action && !!approval.action.submissionAttemptId)
          ? 'recordSubmissions'
          : undefined,
      ),
  );
};
