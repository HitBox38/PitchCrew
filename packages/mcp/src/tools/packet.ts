import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  exportApprovalOptions,
  historyReadQuery,
  packetSchema,
  profileReadQuery,
  readFieldQuery,
  resumeReviewPacketSchema,
} from '@pitchcrew/core';
import { z } from 'zod';
import type { AgentCall } from './client.ts';
import { readOnly } from './constants.ts';

export const registerPacketTools = (
  server: McpServer,
  call: AgentCall,
  isolated = false,
  resumeOnly = false,
  canRequestExportApproval = false,
) => {
  server.registerTool(
    'pitchcrew_get_card',
    {
      title: 'Current application',
      description:
        'Read the assigned application, packet and feedback. A large card lists omittedFields. Request a field by name or dotted path (such as packet.resume or applicationContext.requirements.0).' +
        (isolated
          ? ''
          : ' When a brief decision is pending, briefDecision.context includes the proposed form. applicationContext is the saved brief. Read currentExportApproval for the matching user-approved export. With status approved, use its id to export. With status exported, use its id as exportApprovalId for uploads and the separate final browser submission request. Wait for the user if that request is pending. If currentExportApproval is null, stop export or submission and tell the user what needs review in Pitchcrew.') +
        ' For a long value, append text pages using nextCursor as cursor with the same field.',
      inputSchema: readFieldQuery.shape,
      annotations: readOnly,
    },
    (input) => call('card', { input }),
  );
  if (canRequestExportApproval)
    server.registerTool(
      'pitchcrew_request_export_approval',
      {
        title: 'Check or request packet export approval',
        description:
          'Check the attached job’s export approval by calling without formats. If the user wants a request, pass formats (pdf, docx, both, or an empty array for Markdown only) and optionally layout. Choose formats based on the user’s request and confirmed form requirements. A matching request is reused. If its status is export_incomplete and export has stopped, direct the user to retry that export in Pitchcrew. A new request requires a current reviewed packet and goes to Decisions for the user. This tool cannot approve, export or submit.',
        inputSchema: exportApprovalOptions.shape,
        annotations: { ...readOnly, readOnlyHint: false },
      },
      (input) => call('request_export_approval', { input }),
    );
  server.registerTool(
    'pitchcrew_read_profile',
    {
      title: 'Read source profile',
      description:
        'Read profile Markdown evidence. Small profiles are returned in full. Large profiles list each file’s name and UTF-8 byte size. Pass an exact name to read a file. Short notes return their complete text in value. For long notes or file lists, concatenate text pages using nextCursor as cursor with the same arguments. Parse a paged file list as JSON after the final page.',
      inputSchema: profileReadQuery.shape,
      annotations: readOnly,
    },
    (input) => call('profile', { input }),
  );
  if (!isolated)
    server.registerTool(
      'pitchcrew_get_history',
      {
        title: 'Application history',
        description:
          'Read compact immutable events for the attached card, newest first. Pass nextCursor as beforeEventId for older events. To inspect a snapshot, pass eventId and a field such as data.feedback, data.packet.resume or message. For long values, continue with the same eventId and field and pass nextCursor as cursor.',
        inputSchema: historyReadQuery.shape,
        annotations: readOnly,
      },
      (input) => call('history', { input }),
    );
  server.registerTool(
    'pitchcrew_lint_packet',
    {
      title: 'Check packet evidence',
      description:
        "Check exact source quotes and the user's packet rules. problems lists blocking errors; warnings are advisory. findings give each rule id, severity and document. layout.fonts lists the actual typefaces used for each formatted PDF, including fallbacks. layout reports page counts and warnings, including the one-page resume target. documents reports bounded text extraction, content retention and advisory geometry checks, with per-file findings and DOCX fallback when PDF is unavailable. This is a mechanical check, not a complete factual review." +
        (resumeOnly
          ? ' This specialist run checks only the supplied resume and its claims. Keep hidden coverLetter, formAnswers and note empty; claims may be empty. A resume-scoped result does not validate the full packet.'
          : ''),
      inputSchema: {
        packet: resumeOnly ? resumeReviewPacketSchema : packetSchema,
        linePreview: (resumeOnly ? z.literal('resume') : z.enum(['resume', 'coverLetter']))
          .optional()
          .describe(
            'Return rendered lines and page numbers for this PDF. For long previews, concatenate JSON text pages using nextCursor as cursor with the same packet and linePreview.',
          ),
        cursor: readFieldQuery.shape.cursor,
      },
      annotations: readOnly,
    },
    ({ packet, ...input }) => call('lint', { packet, input }),
  );
  server.registerTool(
    'pitchcrew_get_packet_rules',
    {
      title: 'Read packet rules',
      description:
        "Read the user's packet house rules and a short summary. Only the user can change them in Settings.",
      inputSchema: {},
      annotations: readOnly,
    },
    () => call('packet_rules'),
  );
  if (!isolated)
    server.registerTool(
      'pitchcrew_export_packet',
      {
        title: 'Export approved packet',
        description:
          'Export locally only with an unused user approval bound to this exact packet. Read currentExportApproval.id from pitchcrew_get_card. Agents cannot approve actions.',
        inputSchema: { approvalId: z.uuid() },
        annotations: { ...readOnly, readOnlyHint: false, idempotentHint: false },
      },
      ({ approvalId }) => call('export', { approvalId }),
    );
};
