import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  boardJobsQuery,
  bulkDeleteJobsInput,
  bulkMoveJobsInput,
  maxApplicationPageSize,
  reviewFeedbackInput,
  states,
  updateJobInput,
} from '@pitchcrew/core';
import { z } from 'zod';
import type { AgentCall } from './client.ts';
import { readOnly } from './constants.ts';

export const registerJobTools = (server: McpServer, call: AgentCall) => {
  server.registerTool(
    'pitchcrew_update_job',
    {
      title: 'Correct saved job details',
      description:
        'Requires manageWorkflow. Correct a saved company, title, location or salary from user-provided corrections or reliable evidence, without fetching or reimporting the posting. Supply only changed fields in changes and a reason. Omit cardId for the attached job; attached chats cannot edit another job. Preserves status, posting source, notes and packet files. A change clears stale fit and application context/review evidence and invalidates unused export/browser approvals; the user must review and confirm a fresh brief before drafting and a fresh packet review is required before export. Cannot edit or confirm the brief, rewrite a packet or submit. Finish other active job work and resolve uncertain submissions first; the calling chat may edit its own job. Report success only after the saved result.',
      inputSchema: updateJobInput,
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: true },
    },
    (input) => call('update_job', { input }),
  );
  server.registerTool(
    'pitchcrew_bulk_move_jobs',
    {
      title: 'Move board jobs in bulk',
      description:
        'Requires manageWorkflow. Move 1–100 unique job cardIds to one valid state from any starting statuses, with a shared reason. Each job commits independently with the same checks and approval invalidation as pitchcrew_change_workflow. Returns ordered per-job results and succeeded/failed counts; busy or missing jobs fail without blocking others. Check every result before reporting success. Changes local status only, never exports or submits.',
      inputSchema: bulkMoveJobsInput,
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    (input) => call('bulk_move_jobs', { input }),
  );
  server.registerTool(
    'pitchcrew_bulk_delete_jobs',
    {
      title: 'Delete board jobs in bulk',
      description:
        'Requires manageWorkflow. Delete 1–100 unique job cardIds in any statuses with a shared reason. Each job commits independently with the same history preservation, approval invalidation, queued-work cancellation and routine pausing as pitchcrew_delete_job. Returns ordered per-job results and succeeded/failed counts; busy or missing jobs fail without blocking others. Check every result before reporting success.',
      inputSchema: bulkDeleteJobsInput,
      annotations: {
        ...readOnly,
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    (input) => call('bulk_delete_jobs', { input }),
  );
  server.registerTool(
    'pitchcrew_list_jobs',
    {
      title: 'List board jobs',
      description: `Requires manageWorkflow. Find job IDs across the board. Each response returns up to ${maxApplicationPageSize} jobs. For all matching jobs, pass nextOffset as input.offset with the same filters until nextOffset is null. Returns company, title, status, location and URL. Use readApplications for full application evidence.`,
      inputSchema: { input: boardJobsQuery.optional() },
      annotations: readOnly,
    },
    (input) => call('jobs', input),
  );
  server.registerTool(
    'pitchcrew_change_workflow',
    {
      title: 'Change job status',
      description:
        "Requires manageWorkflow. Move a board job from any status to any status, including terminal statuses. Supply cardId from pitchcrew_list_jobs, or omit it to use the attached job. Records the reason and invalidates unused packet/browser approvals. This changes local board status only; it does not run agents, approve/export packets or submit externally. Wait for active workflow runs to finish. When the Reviewer seat requests changes on the attached job's current packet, review.feedback is required and must list blocking corrections. Optional review.suggestions are advisory. The findings are saved for the next Writer revision against the same confirmed brief. Only the attached Reviewer can supply review.",
      inputSchema: {
        cardId: z.uuid().optional(),
        state: z.enum(states),
        reason: z.string().trim().min(1).max(2000),
        review: reviewFeedbackInput.optional(),
      },
      annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
    },
    (input) => call('workflow', input),
  );
  server.registerTool(
    'pitchcrew_delete_job',
    {
      title: 'Delete a board job',
      description:
        'Requires manageWorkflow. Delete a board job in any status. Supply cardId from pitchcrew_list_jobs, or omit it to use the attached job. Removes the job from the board while retaining event history, invalidates unused approvals, cancels queued follow-ups and pauses attached routines. Wait for active workflow runs to finish.',
      inputSchema: {
        cardId: z.uuid().optional(),
        reason: z.string().trim().min(1).max(2000),
      },
      annotations: {
        ...readOnly,
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
      },
    },
    (input) => call('delete_job', input),
  );
};
