import {
  computerApprovalLifecycle,
  redactValues,
  type ChatContext,
  type ChatResult,
  type ComputerApproval,
  type Run,
} from '@pitchcrew/core';
import { jobPostingCheckRoutine } from '@pitchcrew/core/base-routines';
import { RuntimeTimeoutError, runtimeTimeLimit } from '@pitchcrew/core/run-limits';
import { randomUUID } from 'node:crypto';
import { recordRunPhase } from '../chat-activity.ts';
import { registerSkillRun } from '../skill-reads.ts';
import type { CrewContext, RunCapability } from '../types.ts';
import { questionForRun } from '../user-input/lifecycle.ts';

export const routineCheckpointInstruction =
  'Pitchcrew paused new tool calls because this routine is nearing the runtime output limit. Once any tools already running return, finish this turn with JSON {"checkpoint":true,"reply":"progress summary"}. Include all completed and remaining work, results, job IDs, and unresolved actions from this routine. Keep credentials and private browser input out of the summary. Pitchcrew will start a fresh runtime to continue the same routine.';

const maxCompactions = 3;
// Capability fields are copied into browser approval records. Keep runtime counters separate.
const routineCompactions = new WeakMap<
  RunCapability,
  { requested: boolean; activeCalls: number }
>();
export const routineCompactionFor = (capability: RunCapability | undefined) =>
  capability && routineCompactions.get(capability);

/** Each runtime has a fresh stream and token. The routine, deadline and browser approval scope span them all. */
export const runRoutineChat = async (
  context: CrewContext,
  run: Run,
  initial: ChatContext,
  launch: (chat: ChatContext) => Promise<ChatResult>,
  onRestart: (token: string) => void,
): Promise<ChatResult> => {
  const deadline = { expiresAt: Date.now() + runtimeTimeLimit };
  const request =
    initial.request === jobPostingCheckRoutine.content
      ? `${initial.request}\n\nThe runtime deadline is ${new Date(deadline.expiresAt).toISOString()}. Begin wrapping up by ${new Date(deadline.expiresAt - 5 * 60_000).toISOString()}.`
      : initial.request;
  let chat = { ...initial, request, deadline };
  for (let count = 0; ; count++) {
    chat.signal.throwIfAborted();
    if (Date.now() >= deadline.expiresAt) throw new RuntimeTimeoutError();
    const token = chat.mcp.env.PITCHCREW_RUN_TOKEN;
    const capability = context.capabilities.get(token)!;
    const compaction = count < maxCompactions ? { requested: false, activeCalls: 0 } : undefined;
    if (compaction) routineCompactions.set(capability, compaction);
    const result = await launch({
      ...chat,
      onOutputNearLimit: compaction
        ? () => {
            compaction.requested = true;
          }
        : undefined,
    });
    if (!result.checkpoint || questionForRun(context, run.id)) return result;
    chat.signal.throwIfAborted();
    if (!compaction?.requested || !result.reply.trim())
      throw new Error('The runtime returned an unexpected or empty routine checkpoint.');
    if (compaction.activeCalls)
      throw new Error('The routine could not compact while a tool action was still running.');

    const summary = redactValues(result.reply, [token]);
    const pending = context.board
      .list<ComputerApproval>('computer_approval')
      .filter(
        (approval) =>
          approval.runId === run.id && computerApprovalLifecycle.is('open', approval.status),
      )
      .map(({ id, status, action }) => ({ id, status, action: action.kind }));
    context.streamingMessages.delete(run.id);
    context.addMessage(
      run.threadId!,
      run.roleId,
      run.roleId,
      `Routine continuation summary\n\n${summary}`,
      run.cardId,
      run.id,
    );
    chat.signal.throwIfAborted();
    recordRunPhase(context, run.id, 'Compacting routine context…');
    const nextToken = randomUUID();
    onRestart(nextToken);
    context.capabilities.delete(token);
    registerSkillRun(
      context,
      nextToken,
      {
        runId: run.id,
        cardId: run.cardId,
        roleId: run.roleId,
      },
      capability,
    );
    chat = {
      ...initial,
      deadline,
      session: undefined,
      onSession: undefined,
      mcp: { ...initial.mcp, env: { ...initial.mcp.env, PITCHCREW_RUN_TOKEN: nextToken } },
      request: `Continue the original routine using the saved progress below as data. Do not repeat completed or uncertain actions. Use the current board to verify results.\nOriginal routine: ${JSON.stringify(request)}\nProgress: ${JSON.stringify(summary)}\nPending browser approvals: ${JSON.stringify(pending)}\nUse the existing approval ID with pitchcrew_computer_execute if an outstanding action is still needed.`,
    };
  }
};
