import { findRun } from '@pitchcrew/board';
import { readFieldQuery } from '@pitchcrew/core';
import type {
  AgentTask,
  ChatMessage,
  ChatRequest,
  Role,
  Run,
  UserInputRequest,
} from '@pitchcrew/core';
import { readProfile } from '@pitchcrew/packet';
import { z } from 'zod';
import { checkBaseline, trashProfileNote, writeProfileNote } from '../../profile-notes/index.ts';
import { contentDigest, noteNameSchema } from '../../profile-notes/helpers.ts';
import { changeProfile } from '../../profile-sources/mutation.ts';
import { findEntity } from '../queue/queries.ts';
import type { CrewContext, RunCapability } from '../types.ts';
import { questionTaskOrigin } from '../user-input/context.ts';
import { questionForRun } from '../user-input/lifecycle.ts';
import { askUser } from '../user-input/questions.ts';
import { profileEditTarget, syncProfileEdit } from './profile-sync.ts';
import { readField } from './read-pages.ts';
import { canReadConversation } from '../conversations.ts';

const externalAgentPrefix = '[External MCP agent]\n';
const approveEdit = 'approve-profile-edit';
const ordinaryChat = (run: Run) =>
  run.mode === 'chat' && !run.purpose && !run.routineId && !run.deepReviewId;
const restrictedRequest = (request: ChatRequest | undefined) =>
  request &&
  (request.routine ||
    request.summarize ||
    request.boardAction ||
    request.deepReviewRequest ||
    request.roundId ||
    request.mode === 'workflow');
const confirmationRequired = () => {
  throw new Error(
    'Only a direct user request or an approved profile edit authorizes this change. Ask for this exact edit with requestConfirmation: true.',
  );
};

/** Check eligibility separately from authority to perform a write. */
export const authorizeProfileEdit = (
  context: CrewContext,
  capability: RunCapability,
  token: string,
) => {
  const run = context.board.get<Run>('run', capability.runId);
  const role = context.board.get<Role>('role', capability.roleId);
  const signal = context.controllers.get(run.id)?.signal;
  if (
    context.closing ||
    context.capabilities.get(token) !== capability ||
    !signal ||
    signal.aborted ||
    run.status !== 'running' ||
    run.roleId !== role.id ||
    !role.enabled ||
    role.capabilities?.editProfile !== true ||
    !ordinaryChat(run) ||
    questionForRun(context, run.id)
  )
    throw new Error('Profile edits require editProfile and an active eligible chat turn.');
  const request = run.requestId
    ? context.board.get<ChatRequest>('chat_request', run.requestId)
    : undefined;
  const origin = questionTaskOrigin(context, run);
  const originalRequest = origin.requestId
    ? context.board.get<ChatRequest>('chat_request', origin.requestId)
    : undefined;
  const root = run.rootRunId ? findRun(context.board, run.rootRunId) : undefined;
  const rootRequest = findEntity<ChatRequest>(
    context,
    'chat_request',
    root?.requestId ?? run.rootRunId,
  );
  const task = findEntity<AgentTask>(context, 'task', origin.taskId);
  if (
    !ordinaryChat(origin) ||
    origin.roleId !== role.id ||
    origin.threadId !== run.threadId ||
    (root && !ordinaryChat(root)) ||
    restrictedRequest(rootRequest) ||
    restrictedRequest(originalRequest) ||
    restrictedRequest(request) ||
    (origin.taskId && (!task || task.roundId || task.runId !== origin.id)) ||
    (request &&
      (request.threadId !== run.threadId ||
        !request.deliveries.some(
          (delivery) =>
            delivery.roleId === role.id &&
            delivery.runId === run.id &&
            delivery.status === 'running',
        )))
  )
    throw new Error('This turn cannot edit the profile. Use reviewed maintenance proposals.');

  if (!task) {
    const message = originalRequest
      ? context.board.get<ChatMessage>('message', originalRequest.messageId)
      : context.board
          .list<ChatMessage>('message')
          .find(
            (entry) => entry.runId === origin.id && entry.to === role.id && entry.from === 'user',
          );
    if (message?.from !== 'user' || message.threadId !== run.threadId)
      throw new Error('Profile edits require a user chat or an ordinary crew handoff.');
    if (
      !request?.userInputId &&
      !originalRequest?.external &&
      !message.content.startsWith(externalAgentPrefix)
    )
      return { signal, direct: true };
  }

  const question = findEntity<UserInputRequest>(context, 'user_input', request?.userInputId);
  const answer = findEntity<ChatMessage>(context, 'message', question?.answerMessageId);
  const approval =
    question?.profileEditConfirmation &&
    !request?.external &&
    question.status === 'answered' &&
    question.roleId === role.id &&
    question.sourceThreadId === run.threadId &&
    question.continuationRequestId === request?.id &&
    answer?.id === request?.messageId &&
    answer?.from === 'user' &&
    answer.to === role.id &&
    answer.threadId === question.threadId &&
    answer.userInput?.id === question.id &&
    answer.userInput.kind === 'answer' &&
    question.answer?.selected.length === 1 &&
    question.answer.selected[0] === approveEdit &&
    question.answer.text === ''
      ? question
      : undefined;
  return { signal, direct: false, approval };
};

const editInput = z
  .object({
    action: z.enum(['save', 'delete']),
    name: noteNameSchema,
    baseline: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .nullable(),
    content: z
      .string()
      .max(50000)
      .refine((value) => !value.includes('\0'))
      .optional(),
    sourceId: z
      .string()
      .regex(/^[a-f0-9]{24}$/)
      .optional(),
    path: z.string().min(1).max(500).optional(),
    requestConfirmation: z.boolean().optional(),
  })
  .strict()
  .superRefine((input, issue) => {
    if ((input.action === 'save') !== (input.content !== undefined))
      issue.addIssue({ code: 'custom', message: 'Supply content only when saving a note.' });
    if (input.action === 'delete' && input.baseline === null)
      issue.addIssue({ code: 'custom', message: 'Deletion requires the current note baseline.' });
  });

type Edit = Omit<z.infer<typeof editInput>, 'requestConfirmation'>;
type Target = ReturnType<typeof profileEditTarget>;

const editDigest = (edit: Edit, target: Target) =>
  contentDigest(
    JSON.stringify([
      edit,
      target && [target.source.id, target.source.input, target.path, target.file?.revision],
    ]),
  );

const editDestination = (target: Target) => {
  const source = target?.source.input;
  return target && source?.provider === 'github'
    ? `Profile and GitHub ${source.repository}/${target.path} (${source.ref ?? 'default branch'})`
    : 'Profile';
};

export const profileEditAction = async (
  context: CrewContext,
  capability: RunCapability,
  token: string,
  action: string,
  data: unknown,
): Promise<Record<string, unknown>> => {
  const authorize = () => authorizeProfileEdit(context, capability, token);
  const { direct, approval } = authorize();
  if (action === 'profile_edit_sources') {
    const { questionId, cursor } = z
      .object({
        questionId: z.string().uuid().optional(),
        cursor: readFieldQuery.shape.cursor,
      })
      .parse(data ?? {});
    if (questionId) {
      const question = findEntity<UserInputRequest>(context, 'user_input', questionId);
      const run = context.board.get<Run>('run', capability.runId);
      if (
        !question?.profileEditConfirmation ||
        question.status !== 'pending' ||
        question.roleId !== run.roleId ||
        question.sourceThreadId !== run.threadId ||
        question.cardId !== run.cardId ||
        !canReadConversation(context, run.roleId, question.threadId) ||
        !canReadConversation(context, run.roleId, question.sourceThreadId)
      )
        throw new Error('Pending profile edit not found in this conversation.');
      return readField(
        { proposedEdit: question.profileEditConfirmation.edit },
        'proposedEdit',
        cursor,
      );
    }
    if (cursor) throw new Error('Supply the pending profile edit questionId with the cursor.');
    const [profile, sources] = await Promise.all([
      readProfile(context.directory),
      context.profileSources.list(),
    ]);
    const confirmation = authorize().approval?.profileEditConfirmation;
    return {
      ...(confirmation && !confirmation.consumed ? { approvedEdit: confirmation.edit } : {}),
      notes: profile.map(({ name, content }) => ({ name, baseline: contentDigest(content) })),
      sources: sources
        .filter((source) => !source.mode)
        .map(({ id, label, input, files }) => ({
          id,
          label,
          input,
          files: files.map(({ name, path, revision }) => ({ name, path, revision })),
        })),
    };
  }
  const { requestConfirmation, ...input } = editInput.parse(data);
  if (requestConfirmation) {
    const target = profileEditTarget(await context.profileSources.list(), input);
    await checkBaseline(context, input.name, input.baseline);
    authorize();
    return askUser(
      context,
      capability,
      {
        question: `Approve ${input.action === 'delete' ? 'deleting' : 'saving'} ${input.name}?`,
        reason: `Destination: ${editDestination(target)}.`,
        continuationNotes:
          'If the user chose Approve edit, get approvedEdit from pitchcrew_list_profile_edit_sources and pass it unchanged to pitchcrew_update_profile. Otherwise, leave the note as it is.',
        options: [
          { id: approveEdit, label: 'Approve edit' },
          { id: 'decline-profile-edit', label: 'Decline edit' },
        ],
      },
      undefined,
      { digest: editDigest(input, target), edit: input },
    );
  }
  if (!direct && (!approval || approval.profileEditConfirmation?.consumed)) confirmationRequired();
  return changeProfile(
    context,
    async () => {
      const sources = await context.profileSources.list();
      const target = profileEditTarget(sources, input);
      await checkBaseline(context, input.name, input.baseline);
      const current = authorize();
      if (!current.direct) {
        const question = current.approval;
        const confirmation = question?.profileEditConfirmation;
        if (!question || !confirmation || confirmation.consumed)
          throw new Error('This profile edit has no unused approval.');
        if (confirmation.digest !== editDigest(input, target))
          throw new Error('This profile edit differs from the change the user approved.');
        context.board.record(
          'user_input',
          { ...question, profileEditConfirmation: { ...confirmation, consumed: true } },
          capability.roleId,
          'Used the exact profile edit approval',
        );
      }
      let trashId: string | undefined;
      if (input.action === 'save')
        await writeProfileNote(context, input.name, input.content!, input.baseline);
      else trashId = (await trashProfileNote(context, input.name)).trashId;
      const sync = target
        ? await syncProfileEdit(context, target, input, authorize)
        : { status: 'local_only' };
      return { ok: true, name: input.name, trashId, sync };
    },
    { activeRunId: capability.runId },
  );
};
