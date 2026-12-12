import type {
  ChatContext,
  RunContext,
  RuntimeAdapter,
  RuntimeHealth,
  RuntimeId,
} from '@pitchcrew/core';
import { chatPromptFor, promptFor } from './prompts.ts';
import { parseChatResult, runWorkflowWithRetry } from './results.ts';

export const withChat = (adapter: {
  applicationIsolation?: true;
  applicationIsolationProblem?: RuntimeAdapter['applicationIsolationProblem'];
  reviewSubagents?: { maxConcurrent: number };
  customReasoning?: true;
  id: RuntimeId;
  models: RuntimeAdapter['models'];
  listModels?: RuntimeAdapter['listModels'];
  detect(): Promise<RuntimeHealth>;
  launch(context: RunContext | ChatContext, prompt: string): Promise<string>;
}): RuntimeAdapter => {
  return {
    applicationIsolation: adapter.applicationIsolation,
    applicationIsolationProblem: adapter.applicationIsolationProblem,
    reviewSubagents: adapter.reviewSubagents,
    customReasoning: adapter.customReasoning,
    id: adapter.id,
    models: adapter.models,
    listModels: adapter.listModels,
    detect: () => adapter.detect(),
    run: (context) =>
      runWorkflowWithRetry(context, promptFor(context), (prompt) =>
        adapter.launch(context, prompt),
      ),
    chat: async (context) => parseChatResult(await adapter.launch(context, chatPromptFor(context))),
  };
};
