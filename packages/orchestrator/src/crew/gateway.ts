import { currentExportApproval, exportApprovalRequest, findRun } from '@pitchcrew/board';
import { briefDecision } from './application-context/decision.ts';
import { submitterCard } from './application-context/answer-view.ts';
import { subagentCard } from './deep-reviews/inputs.ts';
import { qualityAgentAction } from '../quality/agent.ts';
import { lintRunPacket } from './gateway/packet.ts';
import { requestExportApproval } from './export-approval.ts';
import { readCardPage, readProfilePage } from './gateway/read-pages.ts';
import { readCardHistory } from './gateway/card-history.ts';
import { cardForAgent } from './pipeline/snapshots.ts';
import { startDeepReview } from './deep-reviews/index.ts';
import { reviewAgentAction } from './deep-reviews/subagents.ts';
import { randomUUID } from 'node:crypto';
import { recordChatActivity } from './chat-activity.ts';
import { observeChatTool } from './gateway/activity.ts';
import { classifyToolFailure, type ToolFailure } from './gateway/failures.ts';
import { askUser } from './user-input/questions.ts';
import { questionForRun } from './user-input/lifecycle.ts';
import { conversationAction, memoryAction } from './gateway/conversations.ts';
import { canReadConversation } from './conversations.ts';
import { requireRole } from './roles.ts';
import { readChatAttachment } from './gateway/attachments.ts';
import {
  defaultCapabilities,
  checkLinkedInDraft,
  describePacketRules,
  exportApprovalOptions,
  workflowSeat,
  draftingCard,
  reviewPerspectiveSchema,
  toolFailureDescriptions,
  type Approval,
  type Card,
  type ChatRequest,
  type Role,
  type Run,
  type ToolFailureReason,
} from '@pitchcrew/core';
import { readProfile } from '@pitchcrew/packet';
import { z } from 'zod';
import { pipelineAction } from './gateway/pipeline.ts';
import { computerAction } from './gateway/computer.ts';
import { checkJobPostings } from './gateway/check-job-postings.ts';
import { connectorAccess, connectorAction } from './gateway/connectors.ts';
import { delegateRound, notifyUser, queueMessage, readMessages } from './gateway/messages.ts';
import { runIsDelegate } from './delegation-rounds.ts';
import { proposeRole, proposeSkill } from './gateway/proposals.ts';
import { changeWorkflow } from './gateway/workflow.ts';
import { correctJobDetails } from './gateway/job-details.ts';
import { profileAction } from './gateway/profile.ts';
import { profileEditAction } from './gateway/profile-edit.ts';
import { routineAction } from './gateway/routines.ts';
import { trackingAction } from './gateway/tracking.ts';
import { insightsAction } from './gateway/insights.ts';
import { jobSourceAction } from './gateway/job-sources.ts';
import type { CrewContext, RunCapability } from './types.ts';
import { beginMcpToolCall } from '../telemetry/mcp.ts';
import { recordGatewayFailure } from '../telemetry/tool-failures.ts';
import { reportTechnicalProblem } from './gateway/diagnostics.ts';
import { canReadRunSkills, readRunSkill } from './gateway/skills.ts';
import { routineCheckpointInstruction, routineCompactionFor } from './routines/compaction.ts';

export const agentCall = async (
  context: CrewContext,
  token: string,
  action: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const compaction = routineCompactionFor(context.capabilities.get(token));
  if (compaction?.requested) throw new Error(routineCheckpointInstruction);
  let finish: (isError: boolean, reason?: ToolFailureReason) => void = () => {};
  try {
    finish = beginMcpToolCall(context, token, action, data);
  } catch {
    // Telemetry initialization must never prevent a scoped tool invocation.
  }
  const finishActivity = observeChatTool(context, token, action, data);
  let failure: ToolFailure | undefined;
  let outcome: unknown;
  if (compaction) compaction.activeCalls++;
  try {
    const result = await dispatchAgentCall(context, token, action, data);
    outcome = result;
    return result;
  } catch (error) {
    // Classified once for the step, the call event and the exception; the error itself is
    // rethrown untouched.
    failure = callFailure(context, token, action, error);
    throw error;
  } finally {
    if (compaction) compaction.activeCalls--;
    finishActivity(failure, outcome);
    finish(!!failure, failure?.reason);
    if (failure) recordGatewayFailure(context, token, action, data, failure.reason);
  }
};

/** Never throws: a classification fault must not replace the tool's own error. */
const callFailure = (
  context: CrewContext,
  token: string,
  action: string,
  error: unknown,
): ToolFailure => {
  try {
    const capability = context.capabilities.get(token);
    const aborted = !!capability && !!context.controllers.get(capability.runId)?.signal.aborted;
    return classifyToolFailure(action, error, aborted, [token]);
  } catch {
    return { reason: 'unclassified', message: toolFailureDescriptions.unclassified };
  }
};

// MCP tools wrap their arguments in `input`, the only free-form field the /api/agent body keeps.
const toolInput = (data: Record<string, unknown>) =>
  (data.input ?? data) as Record<string, unknown>;

const conversationRestriction = (
  context: CrewContext,
  capability: RunCapability,
  run: Run | undefined,
  action: string,
) => {
  if (run?.threadId && !canReadConversation(context, capability.roleId, run.threadId))
    return 'Conversation access was removed.';
  if (
    [
      'messages',
      'conversation_messages',
      'conversations',
      'roles',
      'profile',
      'chat_attachment',
      'recall_memory',
    ].includes(action)
  )
    return;
  if (run?.requestId && context.board.get<ChatRequest>('chat_request', run.requestId).summarize)
    return 'Summarization turns can only read their permitted context.';
  if (questionForRun(context, capability.runId))
    return 'This turn is waiting for user input. End the turn now.';
};

const canRequestExportApproval = (
  context: CrewContext,
  capability: RunCapability,
  run: Run | undefined,
  role: Role,
) =>
  !!capability.cardId &&
  run?.status === 'running' &&
  run.mode === 'chat' &&
  !run.purpose &&
  !run.routineId &&
  run.cardId === capability.cardId &&
  run.roleId === capability.roleId &&
  role.enabled &&
  workflowSeat(role) === 'reviewer' &&
  !runIsDelegate(context, run) &&
  !conversationRestriction(context, capability, run, 'request_export_approval');

const dispatchAgentCall = async (
  context: CrewContext,
  token: string,
  action: string,
  data: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  const capability = context.capabilities.get(token);
  if (!capability || context.controllers.get(capability.runId)?.signal.aborted)
    throw new Error('Run capability is invalid or expired.');
  const role = requireRole(context, capability.roleId);
  if (!role.enabled) throw new Error('This role is paused.');
  const permissions = role.capabilities ?? defaultCapabilities;
  const activeRun = findRun(context.board, capability.runId);
  const isolated =
    activeRun?.purpose === 'application-draft' ||
    activeRun?.purpose === 'application-review' ||
    activeRun?.purpose === 'fit' ||
    activeRun?.purpose === 'packet-evaluation';
  if (action === 'execution_access') {
    if (!activeRun || activeRun.status !== 'running')
      throw new Error('Run capability is invalid or expired.');
    return {
      purpose: activeRun.purpose ?? null,
      delegate: runIsDelegate(context, activeRun),
      requestExportApproval: canRequestExportApproval(context, capability, activeRun, role),
      checkJobPostings:
        permissions.computerUse === true &&
        (!!capability.cardId || permissions.manageWorkflow === true),
      // Read discovery grants once. Individual tool calls still check the live role and run.
      toolPermissions:
        isolated ||
        activeRun.purpose === 'source-extraction' ||
        activeRun.reviewBudgetRequest ||
        conversationRestriction(context, capability, activeRun, action)
          ? null
          : permissions,
      readSkills:
        activeRun.roleId === capability.roleId &&
        activeRun.cardId === capability.cardId &&
        canReadRunSkills(context, activeRun),
      reviewMode: activeRun.deepReviewId
        ? activeRun.reviewSubagentId
          ? 'subagent'
          : activeRun.configuration?.role.workflow === 'writer'
            ? 'writer'
            : activeRun.reviewBudgetRequest
              ? 'budget'
              : 'parent'
        : null,
    };
  }
  if (activeRun?.purpose === 'source-extraction')
    throw new Error(
      'Source extraction cannot call agent tools. Return only the structured source result.',
    );
  if (
    [
      'message',
      'invoke',
      'delegate_round',
      'create_group',
      'invite_agent',
      'transfer_lead',
      'start_deep_review',
    ].includes(action) &&
    runIsDelegate(context, activeRun)
  )
    throw new Error(
      'Delegates in a delegation round cannot message, invoke or delegate other agents. Finish your subtask and reply with your findings.',
    );
  if (action === 'report_technical_problem') {
    if (!activeRun || activeRun.status !== 'running' || questionForRun(context, capability.runId))
      throw new Error('Technical problem reports require an active run.');
    if (activeRun.threadId && !canReadConversation(context, capability.roleId, activeRun.threadId))
      throw new Error('Conversation access was removed.');
    return reportTechnicalProblem(context, capability, data.input ?? data);
  }
  if (
    activeRun?.reviewBudgetRequest &&
    !['card', 'profile', 'packet_rules', 'lint', 'notify_user', 'extend_review_deadline'].includes(
      action,
    )
  )
    throw new Error('A review deadline decision cannot perform this action.');
  if (activeRun?.reviewSubagentId && ['ask_user', 'notify_user'].includes(action))
    throw new Error(
      'Review subagents return findings to the parent; only the parent asks the user.',
    );
  const reviewActions = [
    'start_review_subagent',
    'review_subagents',
    'extend_review_deadline',
    'request_review_time',
  ];
  if (activeRun?.deepReviewId && reviewActions.includes(action))
    return reviewAgentAction(context, capability, action, data.input ?? data);
  if (
    isolated &&
    !['card', 'profile', 'packet_rules', 'lint', 'ask_user', 'notify_user', 'read_skill'].includes(
      action,
    )
  )
    throw new Error('This tool is not available in an isolated application run.');
  if (isolated) {
    const card = context.board.get<Card>('card', capability.cardId!);
    if (card.applicationContext?.revision !== activeRun.contextRevision)
      throw new Error('Application context changed during this run.');
  }
  const restriction = conversationRestriction(context, capability, activeRun, action);
  if (restriction) throw new Error(restriction);
  if (action === 'read_skill') return readRunSkill(context, capability, activeRun, data.input);
  if (action === 'check_linkedin_draft') {
    if (activeRun?.mode !== 'chat' || activeRun.status !== 'running')
      throw new Error('LinkedIn draft checks require an active chat turn.');
    return checkLinkedInDraft(data.input);
  }
  if (action === 'report_progress') {
    if (activeRun?.mode !== 'chat') throw new Error('Progress updates require a chat turn.');
    const { content } = z.object({ content: z.string().trim().min(1).max(1200) }).parse(data);
    const count =
      context.runActivities
        .get(capability.runId)
        ?.entries.filter((entry) => entry.id.startsWith('progress-')).length ?? 0;
    if (count >= 8) throw new Error('Eight progress updates maximum per turn.');
    recordChatActivity(context, capability.runId, {
      id: `progress-${randomUUID()}`,
      kind: 'commentary',
      label: 'Progress update',
      text: content,
      status: 'completed',
    });
    return { ok: true };
  }
  if (action === 'ask_user') return askUser(context, capability, data.input ?? data);
  if (
    [
      'conversations',
      'conversation_messages',
      'create_group',
      'invite_agent',
      'transfer_lead',
    ].includes(action)
  )
    return conversationAction(context, capability, action, toolInput(data));
  if (['recall_memory', 'save_memory'].includes(action))
    return memoryAction(context, capability, action, toolInput(data));
  if (action === 'application_insights')
    return insightsAction(context, capability, token, data.input);
  if (action === 'quality') return qualityAgentAction(context, capability, data.input);
  if (
    ['applications', 'submission_attempts', 'tracking_scan', 'tracking_reconcile'].includes(action)
  )
    return trackingAction(context, capability, token, action, data);
  if (action === 'pipeline_access')
    return {
      reviewPipeline: role.enabled && permissions.reviewPipeline === true,
      proposeCrewChanges: role.enabled && permissions.proposeCrewChanges === true,
    };
  if (
    [
      'read_pipeline',
      'save_pipeline_review',
      'update_pipeline_review',
      'propose_crew_changes',
    ].includes(action)
  )
    return pipelineAction(context, capability, action, data.input);
  if (action === 'job_discovery_access')
    return { discoverJobs: role.enabled && permissions.discoverJobs === true };
  if (['job_sources', 'scan_job_sources', 'import_job_link'].includes(action))
    return jobSourceAction(context, capability, token, action, data);
  if (['routines', 'save_routine', 'delete_routine'].includes(action))
    return routineAction(context, capability, action, data);
  if (['profile_edit_sources', 'update_profile'].includes(action))
    return profileEditAction(context, capability, token, action, data.input);
  if (
    [
      'watched_profile_sources',
      'detect_profile_changes',
      'read_project_watch_file',
      'propose_profile_note',
    ].includes(action)
  )
    return profileAction(context, capability, token, action, data);
  if (action === 'computer_access')
    return {
      enabled: permissions.computerUse === true,
      assessForms: permissions.assessForms === true,
      recordSubmissions: permissions.recordSubmissions === true,
    };
  if (action === 'check_job_postings')
    return checkJobPostings(context, capability, token, data.input);
  if (
    [
      'computer_inspect',
      'computer_wait',
      'computer_tabs',
      'computer_request',
      'computer_execute',
      'assess_form',
      'capture_submission',
    ].includes(action)
  )
    return computerAction(context, capability, token, action, data);
  if (action === 'connector_access') return connectorAccess(context, permissions);
  if (action === 'connector') return connectorAction(context, capability, permissions, data);
  if (action === 'notify_user') return notifyUser(context, capability, data);
  if (action === 'roles')
    return {
      roles: context.board
        .list<Role>('role')
        .filter((item) => !item.retiredAt)
        .map((item) => ({
          id: item.id,
          name: item.name,
          description: item.description,
          enabled: item.enabled,
          workflow: workflowSeat(item),
        })),
    };
  if (action === 'start_deep_review') {
    if (!permissions.invokeAgents || !permissions.manageWorkflow)
      throw new Error('Agent invocation and workflow permissions are required.');
    const input = z
      .object({
        cardId: z.uuid().optional(),
        secondOpinions: z.boolean().default(false),
        requestedPerspectives: z.array(reviewPerspectiveSchema).max(11).default([]),
      })
      .strict()
      .parse(data.input ?? data);
    const cardId = capability.cardId ?? input.cardId;
    if (!cardId) throw new Error('Ask the user to choose a job before starting deep review.');
    if (capability.cardId && input.cardId && input.cardId !== capability.cardId)
      throw new Error('Deep review is scoped to the attached job.');
    const run = await startDeepReview(
      context,
      cardId,
      { secondOpinions: input.secondOpinions, requestedPerspectives: input.requestedPerspectives },
      undefined,
      undefined,
      activeRun?.threadId,
      activeRun?.id,
    );
    return { run };
  }
  if (action === 'messages') return readMessages(context, capability, toolInput(data));
  if (action === 'chat_attachment') return readChatAttachment(context, capability, token, data);
  if (action === 'message' || action === 'invoke')
    return queueMessage(context, capability, permissions, action, data);
  if (action === 'delegate_round')
    return delegateRound(context, capability, permissions, activeRun, data.input ?? data);
  if (action === 'propose') return proposeRole(context, capability, role, data);
  if (action === 'propose_skill') return proposeSkill(context, capability, role, token, data);
  if (action === 'update_job') {
    if (!permissions.manageWorkflow)
      throw new Error('Workflow capability is disabled for your role.');
    return correctJobDetails(context, capability, data.input);
  }
  if (['jobs', 'workflow', 'delete_job', 'bulk_move_jobs', 'bulk_delete_jobs'].includes(action))
    return changeWorkflow(context, capability, permissions, action, data);
  if (['card', 'history', 'export'].includes(action) && !capability.cardId)
    throw new Error('This chat has no attached application.');
  if (action === 'card') {
    const card = context.board.get<Card>('card', capability.cardId!);
    if (isolated) {
      const visible = draftingCard(card, activeRun.purpose);
      return readCardPage(
        activeRun.reviewSubagentId ? subagentCard(visible) : visible,
        toolInput(data),
      );
    }
    const pending = briefDecision(card);
    const visible = {
      ...cardForAgent(capability.roleId === 'submitter' ? submitterCard(card) : card),
      currentExportApproval: currentExportApproval(context.board, card),
    };
    return readCardPage(
      pending ? { ...visible, briefDecision: { context: pending.input.context } } : visible,
      toolInput(data),
    );
  }
  if (action === 'profile')
    return readProfilePage(await readProfile(context.directory), toolInput(data));
  if (action === 'history')
    return readCardHistory(context.board, capability.cardId!, toolInput(data));
  if (action === 'lint')
    return lintRunPacket(
      context,
      data.packet,
      !!activeRun?.reviewSubagentId,
      capability.cardId ?? undefined,
      data.input,
    );
  if (action === 'packet_rules') {
    const state = context.packetRules.current();
    return {
      rules: state.rules,
      custom: state.custom,
      error: state.error,
      summary: describePacketRules(state.rules),
    };
  }
  if (action === 'request_export_approval') {
    const authorize = () => {
      if (
        context.capabilities.get(token) !== capability ||
        context.controllers.get(capability.runId)?.signal.aborted ||
        !canRequestExportApproval(
          context,
          capability,
          findRun(context.board, capability.runId),
          requireRole(context, capability.roleId),
        )
      )
        throw new Error(
          'Export approval requests require an active Reviewer chat for the attached job.',
        );
      return capability.roleId;
    };
    authorize();
    const card = context.board.get<Card>('card', capability.cardId!);
    const { formats, layout } = exportApprovalOptions.parse(toolInput(data));
    let approval = exportApprovalRequest(context.board, card);
    if (!approval && formats) {
      await requestExportApproval(context, card, formats, layout, authorize);
      approval = exportApprovalRequest(context.board, context.board.get<Card>('card', card.id));
    }
    if (approval) return { approval: { id: approval.id, status: approval.status } };
    if (formats)
      throw new Error('No current export request was found. Check the job before retrying.');
    return {
      approval: null,
      message:
        'Status check only. No current export approval was found or requested. To request approval from the user, pass formats such as ["pdf"], ["docx"], ["pdf", "docx"], or [] for Markdown only.',
    };
  }
  if (action === 'export') {
    const approval = context.board.get<Approval>('approval', String(data.approvalId));
    if (approval.cardId !== capability.cardId)
      throw new Error('This run cannot access another application.');
    return {
      directory: await context.exportPacket(approval.id, () => {
        if (
          context.capabilities.get(token) !== capability ||
          context.controllers.get(capability.runId)?.signal.aborted
        )
          throw new Error('Run capability is invalid or expired.');
        if (!requireRole(context, capability.roleId).enabled)
          throw new Error('This role is paused.');
      }),
    };
  }
  throw new Error('This tool is not allowed.');
};
