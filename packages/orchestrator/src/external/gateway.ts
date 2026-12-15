import { runLifecycle } from '@pitchcrew/core';
import {
  changeJobState,
  conversationHistory,
  conversationReviewPage,
  deepReviewDetail,
  deepReviewSecondOpinionVerdicts,
  deleteJob,
  digestArtifacts,
  exportApprovalRequest,
  listDeepReviews,
  runHeaders,
  updateJobDetails,
  runsWithStatus,
} from '@pitchcrew/board';
import type {
  Approval,
  Card,
  Conversation,
  DeepReview,
  Role,
  Run,
  RunActivity,
} from '@pitchcrew/core';
import { externalTools } from '@pitchcrew/mcp/external/tools';
import { readProfile, verifiedArtifact } from '@pitchcrew/packet';
import { z } from 'zod';
import type { CrewContext } from '../crew/types.ts';
import { createConversation } from '../crew/conversations.ts';
import { sendConversation } from '../crew/conversation-queue.ts';
import { chatSubmissionIdentity } from '../crew/chat-submissions.ts';
import { startDeepReview } from '../crew/deep-reviews/index.ts';
import { deepReviewSummaryHeading, reviewSummaryMessage } from '../crew/deep-reviews/summary.ts';
import { workspaceQueue } from '../crew/queue/projection.ts';
import { activeRuns } from '../crew/queue/queries.ts';
import { assertProfileReady, changeProfile } from '../profile-sources/mutation.ts';
import { createExternalJob } from './jobs.ts';
import { answerExternalQuestion, pendingExternalQuestions } from './questions.ts';
import {
  confirmApplicationBrief,
  evaluateJobFit,
  externalBrief,
  fitStatus,
  prepareApplicationBrief,
} from './application-brief.ts';

const actor = 'external-mcp';
const page = <T>(items: T[], offset: number, limit: number) => ({
  items: items.slice(offset, offset + limit),
  total: items.length,
  nextOffset: offset + limit < items.length ? offset + limit : null,
});
/**
 * The step fields the user sees in chat, which external agents read with the user's access: a
 * tool step's kind, public detail and failure reason included. Rebuilt rather than passed
 * through, so nothing else a step object may carry ever leaves.
 */
const visibleActivity = (entries: RunActivity[] | undefined) =>
  entries?.map(({ id, kind, label, text, tool, detail, error, status, startedAt, finishedAt }) => ({
    id,
    kind,
    label,
    text,
    tool,
    detail,
    error,
    status,
    startedAt,
    finishedAt,
  }));
const reviewFailure = (status: DeepReview['status'] | Run['status']) => {
  if (status === 'failed') return 'Deep review failed.';
  if (status === 'cancelled') return 'Deep review cancelled.';
};
const reviewRunFailure = (run: Pick<Run, 'deepReviewId' | 'status'>) =>
  run.deepReviewId ? reviewFailure(run.status) : undefined;
const visibleRun = (context: CrewContext, run: Run) => ({
  id: run.id,
  cardId: run.cardId,
  threadId: run.threadId,
  roleId: run.roleId,
  status: run.status,
  mode: run.mode,
  message: reviewRunFailure(run) ?? run.message,
  startedAt: run.startedAt,
  finishedAt: run.finishedAt,
  activity: visibleActivity(context.runActivities.get(run.id)?.entries ?? run.activity),
  activityTruncated: context.runActivities.get(run.id)?.truncated ?? run.activityTruncated,
});
// Keep the summary and verdicts early for clients that preview only the start of a result.
const externalReviewDetail = (context: CrewContext, report: DeepReview, offset = 0) => {
  const failure =
    reviewFailure(report.status) ?? (report.error ? 'Deep review incomplete.' : undefined);
  const publicReport = failure ? { ...report, error: failure, summary: failure } : report;
  const detail = deepReviewDetail(context.board, publicReport, offset);
  return {
    summaryMessage: reviewSummaryMessage(publicReport),
    secondOpinionVerdicts: deepReviewSecondOpinionVerdicts(context.board, report.id),
    ...detail,
    subagents: detail.subagents.map((child) =>
      child.error ? { ...child, error: 'Second opinion did not complete.' } : child,
    ),
  };
};
const idleCard = (context: CrewContext, id: string) => {
  const card = context.board.get<Card>('card', id);
  if (
    card.owner ||
    runsWithStatus(context.board, runLifecycle.groups.live).some((run) => run.cardId === id)
  )
    throw new Error('Finish or cancel active job work before changing this job.');
  return card;
};

/** External callers have an explicit allowlist, never the user API or an internal run capability. */
export const externalCall = async (
  context: CrewContext,
  action: string,
  data: unknown,
): Promise<Record<string, unknown>> => {
  switch (action) {
    case 'status': {
      externalTools.status.schema.parse(data);
      const cards = context.board.list<Card>('card');
      return {
        jobs: cards.length,
        states: Object.fromEntries(
          [...new Set(cards.map((card) => card.state))].map((state) => [
            state,
            cards.filter((card) => card.state === state).length,
          ]),
        ),
        agents: context.board
          .list<Role>('role')
          .map(({ id, name, enabled, retiredAt, workflow, runtime }) => ({
            id,
            name,
            enabled,
            retired: !!retiredAt,
            workflow,
            runtime,
            usageLimit: context.runtimeMaintenance.limit(runtime),
            available:
              !context.runtimeMaintenance.limit(runtime) &&
              enabled &&
              !retiredAt &&
              context.runtimes.some(
                (item) => item.id === runtime && (item.available || item.checking),
              ),
          })),
      };
    }
    case 'list_jobs': {
      const input = externalTools.list_jobs.schema.parse(data);
      const query = input.query?.toLowerCase() ?? '';
      const cards = context.board
        .list<Card>('card')
        .filter(
          (card) =>
            (!input.state || card.state === input.state) &&
            `${card.company} ${card.title} ${card.location}`.toLowerCase().includes(query),
        );
      return page(
        cards.map(({ id, company, title, state, location, url, updatedAt }) => ({
          id,
          company,
          title,
          state,
          location,
          url,
          updatedAt,
        })),
        input.offset,
        input.limit,
      );
    }
    case 'read_job': {
      const { cardId, reviewOffset, subagentOffset } = externalTools.read_job.schema.parse(data);
      const saved = context.board.get<Card>('card', cardId);
      const { sourceHtml: _sourceHtml, ...card } = saved;
      const { reviews, nextOffset } = listDeepReviews(context.board, cardId, reviewOffset, 1);
      const report = reviews[0] && context.board.get<DeepReview>('deep_review', reviews[0].id);
      return {
        deepReview: report ? externalReviewDetail(context, report, subagentOffset) : null,
        nextReviewOffset: nextOffset,
        card: { ...card, currentExportApproval: exportApprovalRequest(context.board, saved) },
        briefDecision: externalBrief(saved).briefDecision,
        fitStatus: fitStatus(context, card),
      };
    }
    case 'read_export_files': {
      const { approvalId } = externalTools.read_export_files.schema.parse(data);
      let approval: Approval;
      try {
        approval = context.board.get<Approval>('approval', approvalId);
      } catch (error) {
        if ((error as Error).message !== 'approval not found.') throw error;
        throw new Error(
          'Export approval not found. Read card.currentExportApproval.id with read_job.',
        );
      }
      if (!approval.artifacts?.length)
        throw new Error(
          'This export approval has no frozen files. It was requested for Markdown only; request PDF or DOCX formats in Pitchcrew.',
        );
      if (approval.artifactDigest !== digestArtifacts(approval.artifacts))
        throw new Error('Reviewed artifacts changed.');
      const { id, cardId, status, createdAt, decidedAt } = approval;
      return {
        approval: {
          id,
          cardId,
          status,
          createdAt,
          decidedAt,
          current:
            exportApprovalRequest(context.board, context.board.get<Card>('card', cardId))?.id ===
            id,
        },
        files: approval.artifacts.map((artifact) => ({
          name: artifact.name,
          mimeType: artifact.mimeType,
          source: artifact.source,
          size: verifiedArtifact(artifact).length,
          digest: artifact.digest,
          uri: `pitchcrew://approvals/${id}/files/${artifact.name}`,
          bytes: artifact.bytes,
        })),
      };
    }
    case 'prepare_application_brief':
      return prepareApplicationBrief(
        context,
        externalTools.prepare_application_brief.schema.parse(data),
      );
    case 'confirm_application_brief':
      return confirmApplicationBrief(
        context,
        externalTools.confirm_application_brief.schema.parse(data),
      );
    case 'evaluate_job_fit':
      return evaluateJobFit(context, externalTools.evaluate_job_fit.schema.parse(data));
    case 'start_deep_review': {
      const { cardId, ...options } = externalTools.start_deep_review.schema.parse(data);
      context.board.get<Card>('card', cardId);
      if (activeRuns(context).some((run) => run.cardId === cardId))
        throw new Error('Job run active. Wait for it to finish before starting a deep review.');
      const run = await startDeepReview(
        context,
        cardId,
        options,
        undefined,
        undefined,
        undefined,
        undefined,
        actor,
      );
      return { runId: run.id, reviewId: run.deepReviewId, threadId: run.threadId };
    }
    case 'read_profile':
      externalTools.read_profile.schema.parse(data);
      return { files: await readProfile(context.directory) };
    case 'sync_profile_from_repo': {
      const { sourceId } = externalTools.sync_profile_from_repo.schema.parse(data);
      assertProfileReady(context);
      const { result, apply } = await context.profileSources.prepareGithubSync(sourceId);
      if (apply) await changeProfile(context, apply);
      return result;
    }
    case 'list_conversations': {
      const input = externalTools.list_conversations.schema.parse(data);
      return page(
        context.board
          .list<Conversation>('conversation')
          .filter((item) => item.archived === input.archived)
          .map(({ id, title, kind, participants, cardId, updatedAt }) => ({
            id,
            title,
            kind,
            participants,
            cardId,
            updatedAt,
          })),
        input.offset,
        input.limit,
      );
    }
    case 'read_conversation': {
      const input = externalTools.read_conversation.schema.parse(data);
      context.board.get<Conversation>('conversation', input.conversationId);
      const history = conversationHistory(context.board, input.conversationId, input.anchor);
      const runIds = history.items.flatMap((item) =>
        item.kind === 'turn' ? [item.run.id] : item.message.runId ? [item.message.runId] : [],
      );
      const runs = runHeaders(context.board, runIds);
      const reviewIds = [...runs.values()].flatMap((run) =>
        run.deepReviewId ? [run.deepReviewId] : [],
      );
      const { reviewId, nextReviewOffset } = conversationReviewPage(
        context.board,
        input.conversationId,
        reviewIds,
        input.reviewOffset,
      );
      const report = reviewId && context.board.get<DeepReview>('deep_review', reviewId);
      return {
        pendingQuestions: pendingExternalQuestions(context, input.conversationId),
        deepReviews: report ? [externalReviewDetail(context, report, input.subagentOffset)] : [],
        nextReviewOffset,
        ...history,
        items: history.items.map((item) => {
          if (item.kind === 'turn') return { ...item, run: visibleRun(context, item.run) };
          const { message } = item;
          const run = message.runId ? runs.get(message.runId) : undefined;
          const failure = run && reviewRunFailure(run);
          if (
            !failure ||
            message.from !== run?.roleId ||
            !message.content.startsWith(deepReviewSummaryHeading)
          )
            return item;
          const savedHeading = `${deepReviewSummaryHeading} ${run.message}\n`;
          const remainder = message.content.startsWith(savedHeading)
            ? `\n${message.content.slice(savedHeading.length)}`
            : '';
          return {
            ...item,
            message: { ...message, content: `${deepReviewSummaryHeading} ${failure}${remainder}` },
          };
        }),
      };
    }
    case 'read_run': {
      const { runId, subagentOffset } = externalTools.read_run.schema.parse(data);
      const run = context.board.get<Run>('run', runId);
      const report =
        run.deepReviewId && context.board.get<DeepReview>('deep_review', run.deepReviewId);
      return {
        deepReview: report ? externalReviewDetail(context, report, subagentOffset) : null,
        run: visibleRun(context, run),
      };
    }
    case 'read_message_receipt': {
      const { conversationId, clientRequestId } =
        externalTools.read_message_receipt.schema.parse(data);
      return { request: chatSubmissionIdentity(context, conversationId, clientRequestId) };
    }
    case 'read_queue': {
      externalTools.read_queue.schema.parse(data);
      const queue = workspaceQueue(context);
      return {
        queue: {
          ...queue,
          queues: queue.queues.map((item) => ({
            ...item,
            runs: item.runs.map((run) => visibleRun(context, run)),
          })),
        },
      };
    }
    case 'create_job':
      return createExternalJob(context, data);
    case 'update_job': {
      const input = externalTools.update_job.schema.parse(data);
      idleCard(context, input.cardId);
      return {
        card: updateJobDetails(context.board, input.cardId, input.changes, actor, '', input.reason),
      };
    }
    case 'move_job': {
      const input = externalTools.move_job.schema.parse(data);
      idleCard(context, input.cardId);
      return {
        card: changeJobState(context.board, input.cardId, input.state, actor, input.reason),
      };
    }
    case 'delete_job': {
      const input = externalTools.delete_job.schema.parse(data);
      idleCard(context, input.cardId);
      deleteJob(context.board, input.cardId, actor, input.reason);
      return { ok: true, cardId: input.cardId };
    }
    case 'create_conversation': {
      const input = externalTools.create_conversation.schema.parse(data);
      return {
        conversation: createConversation(
          context,
          { ...input, leadId: input.leadId ?? input.participants[0] },
          actor,
        ),
      };
    }
    case 'answer_question':
      return answerExternalQuestion(context, externalTools.answer_question.schema.parse(data));
    case 'send_message': {
      const { conversationId, content, clientRequestId } =
        externalTools.send_message.schema.parse(data);
      // Marked external: its runs and their follow-ups browse in Supervised.
      return {
        request: await sendConversation(
          context,
          conversationId,
          { content: `[External MCP agent]\n${content}`, intent: 'queue', clientRequestId },
          { external: true },
        ),
      };
    }
    default:
      throw new Error('Unknown external MCP action. Use the advertised external tools.');
  }
};

export const externalRequest = z
  .object({
    action: z.enum(
      Object.keys(externalTools) as [keyof typeof externalTools, ...(keyof typeof externalTools)[]],
    ),
    input: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();
