import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { unboundUserQuestionInput, userQuestionInput, type Run } from '@pitchcrew/core';
import { z } from 'zod';
import type { AgentCall } from './client.ts';
import { readOnly } from './constants.ts';

export const registerApplicationInputTools = (
  server: McpServer,
  call: AgentCall,
  purpose: Run['purpose'],
) => {
  const assessment = purpose === 'fit' || purpose === 'packet-evaluation';
  server.registerTool(
    'pitchcrew_ask_user',
    {
      description: assessment
        ? 'Ask for information needed for this assessment, such as a practical constraint, without applicationRequirementId. The saved question and user answer are reference data for your assessment of this job, not confirmed application answers or Profile evidence. Asking ends this turn; do not call more tools. The user answer resumes only your isolated workflow. Questions never grant approval.'
        : 'Ask for a missing application answer. Use applicationRequirementId for a confirmed personal requirement, or use the exact unique assessed form field label as question. Put explanations in reason, not question; unbound questions are rejected when the brief already has a personal requirement or unique assessed form field to attach them to. When the confirmed brief lists no form questions, ask without applicationRequirementId; the saved answer is shared with later isolated drafting and review. Credit answers already in the packet application answers rather than asking again. Managed deep-review clarifications remain available in that review. Asking ends this turn; the user answer resumes only your isolated workflow.',
      inputSchema: assessment ? unboundUserQuestionInput.strict() : userQuestionInput,
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    (input) => call('ask_user', { input }),
  );
  server.registerTool(
    'pitchcrew_notify_user',
    {
      description: 'Save an application progress message for the user. This grants no approval.',
      inputSchema: {
        kind: z.enum(['message', 'attention']),
        content: z.string().trim().min(1).max(8000),
      },
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    (input) => call('notify_user', input),
  );
};
