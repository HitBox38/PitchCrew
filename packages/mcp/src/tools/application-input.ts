import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { applicationUserQuestionInput, unboundUserQuestionInput, type Run } from '@pitchcrew/core';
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
        ? 'Ask for information needed for this assessment, such as a practical constraint, without applicationRequirementId. Lead with the specific question, put background in reason, and use short Markdown paragraphs or lists for several items. The saved question and user answer are reference data for your assessment of this job, not confirmed application answers or Profile evidence. Asking ends this turn; do not call more tools. The user answer resumes only your isolated workflow. Questions never grant approval.'
        : 'Ask for a missing application answer. Use applicationRequirementId for a confirmed personal requirement, or use the exact label of one assessed form question. Several options can share that label and choiceGroup. Put explanations in reason, using short Markdown paragraphs or lists for several items. In ordinary drafting or review, when the confirmed brief has no personal requirement or uniquely labeled assessed form question, or several assessed controls share the exact label you ask without one shared choiceGroup, use personalApplicationAnswer: true only for a missing personal fact needed in the application. Later isolated drafting and review can read that answer for the same confirmed revision. Credit answers already in the packet application answers. Ask managed deep-review clarifications without personalApplicationAnswer and use the answers within that review. Asking ends this turn; the user answer resumes only your isolated workflow.',
      inputSchema: assessment ? unboundUserQuestionInput.strict() : applicationUserQuestionInput,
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
