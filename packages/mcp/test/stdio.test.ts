import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { cardInput, defaultCapabilities, type ComputerApproval, type Role } from '@pitchcrew/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { saveAttachments } from '../../orchestrator/src/crew/attachments/storage.ts';
import { randomUUID } from 'node:crypto';
import { afterEach, expect, it } from 'vitest';
import { createDaemon } from '../../orchestrator/src/server.ts';
import {
  isolateRuntimes,
  reservePort,
  restoreRuntimes,
} from '../../orchestrator/test/helpers/daemon.ts';
import { packet, profile } from './fixtures/evaluation.ts';

afterEach(restoreRuntimes);
it('connects the real stdio server to a scoped daemon and preserves approval boundaries', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-mcp-test-'));
  expect(resolve(directory).startsWith(resolve(tmpdir(), 'pitchcrew-mcp-test-'))).toBe(true);
  isolateRuntimes();
  const reservation = await reservePort();
  const daemon = await createDaemon({
    dev: true,
    ui: false,
    directory,
    port: reservation.port,
    seedSkills: false,
  });
  const client = new Client({ name: 'pitchcrew-contract-test', version: '1.0.0' });
  try {
    await reservation.listen(daemon.http);
    for (const file of profile) await daemon.service.saveProfile(file.name, file.content);
    const board = daemon.service.board;
    const sourceHtml = '<article>' + 'fictional source 🐦'.repeat(1600) + '</article>';
    const card = board.createCard(
      cardInput.parse({
        company: 'Fixture Studio',
        title: 'Frontend Engineer',
        description: 'Build accessible scheduling interfaces.',
        sourceHtml,
      }),
    );
    board.move(card.id, 'shortlisted', 'user');
    board.move(card.id, 'drafting', 'writer');
    board.updateCard(card.id, { packet }, 'writer', 'Drafted packet');
    board.move(card.id, 'in_review', 'writer');
    board.updateCard(
      card.id,
      { feedback: ['The earlier latency claim had no evidence.'] },
      'reviewer',
      'Requested evidence correction',
    );
    board.move(card.id, 'changes_requested', 'reviewer');
    board.move(card.id, 'drafting', 'writer');
    board.move(card.id, 'in_review', 'writer');
    board.updateCard(card.id, { feedback: [] }, 'reviewer', 'Verified corrected source quotes');
    board.move(card.id, 'agreed', 'reviewer');
    reviewFixturePacket(board, card.id);
    const approval = board.requestApproval(card.id);
    // A deterministic capability fixture avoids launching or spending tokens on a provider CLI.
    board.record(
      'run',
      {
        id: 'fixture',
        cardId: card.id,
        roleId: 'reviewer',
        runtime: 'demo',
        mode: 'chat',
        status: 'running',
        message: 'Fixture capability',
        startedAt: '',
        finishedAt: null,
      },
      'reviewer',
      'Fixture run',
    );
    const token = 'fixture-run-capability';
    daemon.service.capabilities.set(token, {
      runId: 'fixture',
      cardId: card.id,
      roleId: 'reviewer',
    });
    daemon.service.controllers.set('fixture', new AbortController());
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [
        '--import',
        import.meta.resolve('tsx'),
        fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
      ],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(
            (entry): entry is [string, string] => entry[1] !== undefined,
          ),
        ),
        PITCHCREW_DAEMON_URL: daemon.url,
        PITCHCREW_RUN_TOKEN: token,
      },
      stderr: 'pipe',
    });
    await client.connect(transport);
    const [attachment] = await saveAttachments(directory, [
      { name: 'fixture.md', data: Buffer.from('Fictional attachment text.').toString('base64') },
    ]);
    const attachmentMessageId = randomUUID();
    board.record(
      'message',
      {
        id: attachmentMessageId,
        from: 'user',
        to: 'reviewer',
        threadId: 'reviewer',
        cardId: card.id,
        runId: 'fixture',
        content: '',
        createdAt: new Date().toISOString(),
        attachments: [attachment],
      },
      'user',
      'Fixture attached file',
    );
    const attachmentRead = await client.callTool({
      name: 'pitchcrew_read_chat_attachment',
      arguments: { messageId: attachmentMessageId, attachmentId: attachment.id },
    });
    expect(attachmentRead.isError, JSON.stringify(attachmentRead)).not.toBe(true);
    expect(attachmentRead.structuredContent).toMatchObject({
      text: 'Fictional attachment text.',
      truncated: false,
    });
    const listed = await client.listTools();
    expect(
      (await client.callTool({ name: 'pitchcrew_request_export_approval', arguments: {} }))
        .structuredContent,
    ).toEqual({ approval: { id: approval.id, status: 'pending' } });
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual(
      [
        'pitchcrew_check_linkedin_draft',
        'pitchcrew_application_quality',
        'pitchcrew_list_conversations',
        'pitchcrew_read_conversation',
        'pitchcrew_create_group',
        'pitchcrew_invite_agent',
        'pitchcrew_transfer_lead',
        'pitchcrew_recall_memory',
        'pitchcrew_save_memory',
        'pitchcrew_export_packet',
        'pitchcrew_request_export_approval',
        'pitchcrew_list_connectors',
        'pitchcrew_list_roles',
        'pitchcrew_get_card',
        'pitchcrew_get_history',
        'pitchcrew_lint_packet',
        'pitchcrew_get_packet_rules',
        'pitchcrew_read_profile',
        'pitchcrew_read_messages',
        'pitchcrew_read_chat_attachment',
        'pitchcrew_message_agent',
        'pitchcrew_notify_user',
        'pitchcrew_report_progress',
        'pitchcrew_report_technical_problem',
        'pitchcrew_ask_user',
        'pitchcrew_invoke_agent',
        'pitchcrew_delegate_round',
        'pitchcrew_start_deep_review',
        'pitchcrew_propose_role_changes',
        'pitchcrew_propose_skill',
        'pitchcrew_change_workflow',
        'pitchcrew_list_jobs',
        'pitchcrew_update_job',
        'pitchcrew_delete_job',
        'pitchcrew_bulk_move_jobs',
        'pitchcrew_bulk_delete_jobs',
        'pitchcrew_list_routines',
        'pitchcrew_save_routine',
        'pitchcrew_delete_routine',
        'pitchcrew_list_watched_profile_sources',
        'pitchcrew_list_profile_edit_sources',
        'pitchcrew_update_profile',
        'pitchcrew_detect_profile_changes',
        'pitchcrew_read_project_watch_file',
        'pitchcrew_propose_profile_note',
        'pitchcrew_search_applications',
        'pitchcrew_read_submission_attempts',
        'pitchcrew_application_insights',
        'pitchcrew_scan_application_mail',
        'pitchcrew_reconcile_application_mail',
      ].sort(),
    );
    const routineInput = {
      name: 'Fictional scheduled check',
      roleId: 'writer',
      content: 'Review fictional applications.',
      startAt: '2030-01-01T09:00:00Z',
      timezone: 'UTC',
      intervalMinutes: 60,
      maxRuns: 3,
    };
    const scheduled = await client.callTool({
      name: 'pitchcrew_save_routine',
      arguments: { input: routineInput },
    });
    expect(scheduled.isError).not.toBe(true);
    expect(scheduled.structuredContent).toMatchObject({
      routine: { createdBy: 'reviewer', roleId: 'writer', maxRuns: 3, runCount: 0 },
    });
    const routineId = (scheduled.structuredContent as { routine: { id: string } }).routine.id;
    const routineList = await client.callTool({ name: 'pitchcrew_list_routines', arguments: {} });
    expect(routineList.structuredContent).toMatchObject({
      routines: expect.arrayContaining([expect.objectContaining({ id: routineId })]),
    });
    const edited = await client.callTool({
      name: 'pitchcrew_save_routine',
      arguments: {
        routineId,
        input: { ...routineInput, name: 'Edited scheduled check', enabled: false },
      },
    });
    expect(edited.structuredContent).toMatchObject({
      routine: { id: routineId, name: 'Edited scheduled check', enabled: false },
    });
    expect(
      (await client.callTool({ name: 'pitchcrew_delete_routine', arguments: { routineId } }))
        .structuredContent,
    ).toMatchObject({ ok: true });
    expect(daemon.service.routines().some((routine) => routine.id === routineId)).toBe(false);
    const notified = await client.callTool({
      name: 'pitchcrew_notify_user',
      arguments: { kind: 'attention', content: 'Which fictional profile should I review?' },
    });
    expect(notified.structuredContent).toMatchObject({
      message: { from: 'reviewer', to: 'user', notification: 'attention' },
    });
    const proposed = await client.callTool({
      name: 'pitchcrew_propose_role_changes',
      arguments: {
        reason: 'Use stricter evidence checks.',
        changes: { instructions: 'Check every registered quotation.' },
      },
    });
    expect(proposed.structuredContent).toMatchObject({
      proposal: { roleId: 'reviewer', status: 'pending' },
    });
    const suggested = await client.callTool({
      name: 'pitchcrew_propose_skill',
      arguments: {
        reason: 'Use a shared evidence checklist.',
        suggestion: {
          kind: 'custom',
          skill: {
            name: 'Evidence checklist',
            content: 'Verify each quote against the profile.',
            scope: 'all',
            roleIds: [],
          },
        },
      },
    });
    expect(suggested.structuredContent).toMatchObject({
      proposal: {
        roleId: 'reviewer',
        threadId: 'crew',
        status: 'pending',
        skill: { name: 'Evidence checklist' },
      },
    });
    expect((await daemon.service.snapshot()).skills).toEqual([]);
    const messaged = await client.callTool({
      name: 'pitchcrew_message_agent',
      arguments: { roleId: 'writer', content: 'Please explain your evidence sources.' },
    });
    expect(messaged.structuredContent).toMatchObject({
      task: { roleId: 'writer', status: 'queued', mode: 'chat' },
    });
    const messages = await client.callTool({ name: 'pitchcrew_read_messages', arguments: {} });
    const dm = (await daemon.service.snapshot()).conversations!.find(
      (item) => item.kind === 'agent_dm',
    )!;
    expect(messages.structuredContent).toMatchObject({
      messages: expect.arrayContaining([
        expect.objectContaining({ threadId: dm.id, from: 'reviewer', to: 'writer' }),
      ]),
    });
    const prefix = 'x'.repeat(499);
    const longText = prefix + '🌱 Fictional message '.repeat(480);
    const large = daemon.service.addMessage(dm.id, 'writer', 'reviewer', longText, card.id, null);
    daemon.service.board.record(
      'message',
      { ...large, memoryIds: ['fixture-memory'] },
      'writer',
      'Referenced fixture',
    );
    const recent = await client.callTool({
      name: 'pitchcrew_read_messages',
      arguments: { limit: 1 },
    });
    expect(recent.structuredContent).toMatchObject({
      messages: [
        {
          id: large.id,
          content: prefix,
          truncated: true,
          omittedFields: expect.arrayContaining(['content', 'memoryIds']),
        },
      ],
      beforeId: large.id,
    });
    expect(Buffer.byteLength(JSON.stringify(recent.structuredContent))).toBeLessThan(8192);
    const olderMessages = await client.callTool({
      name: 'pitchcrew_read_messages',
      arguments: { beforeId: large.id },
    });
    expect(olderMessages.structuredContent).toEqual(messages.structuredContent);
    let messageCursor: string | null = null;
    let restoredMessage = '';
    do {
      const result = await client.callTool({
        name: 'pitchcrew_read_conversation',
        arguments: {
          conversationId: dm.id,
          messageId: large.id,
          ...(messageCursor ? { cursor: messageCursor } : {}),
        },
      });
      expect(result.isError).not.toBe(true);
      const part = result.structuredContent as { text: string; nextCursor: string | null };
      expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThan(8192);
      restoredMessage += part.text;
      messageCursor = part.nextCursor;
    } while (messageCursor);
    expect(restoredMessage).toBe(longText);
    const current = await client.callTool({ name: 'pitchcrew_get_card', arguments: {} });
    expect(current.structuredContent).toMatchObject({
      card: { id: card.id, packet, state: 'awaiting_approval' },
      omittedFields: expect.arrayContaining(['sourceHtml']),
    });
    expect(Buffer.byteLength(JSON.stringify(current.structuredContent))).toBeLessThan(8192);
    let sourceCursor: string | null = null;
    let restored = '';
    do {
      const result = await client.callTool({
        name: 'pitchcrew_get_card',
        arguments: { field: 'sourceHtml', ...(sourceCursor ? { cursor: sourceCursor } : {}) },
      });
      expect(result.isError).not.toBe(true);
      const part = result.structuredContent as { text: string; nextCursor: string | null };
      expect(Buffer.byteLength(JSON.stringify(part))).toBeLessThan(8192);
      restored += part.text;
      sourceCursor = part.nextCursor;
    } while (sourceCursor);
    expect(restored).toBe(sourceHtml);
    // Give both fields the same long value, so only the field name distinguishes their cursors.
    board.updateCard(card.id, { feedback: [sourceHtml] }, 'reviewer', 'Set long feedback');
    const feedbackField = 'feedback.0';
    const feedbackPage = await client.callTool({
      name: 'pitchcrew_get_card',
      arguments: { field: feedbackField },
    });
    const { nextCursor: cursor } = feedbackPage.structuredContent as { nextCursor: string | null };
    expect(cursor).toEqual(expect.any(String));
    const continueField = (field: string) =>
      client.callTool({
        name: 'pitchcrew_get_card',
        arguments: { field, cursor },
      });
    const stale = {
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('Field changed') }],
    };
    expect(await continueField('sourceHtml')).toMatchObject(stale);
    board.updateCard(
      card.id,
      { feedback: [sourceHtml + ' updated'] },
      'reviewer',
      'Edited long feedback',
    );
    expect(await continueField(feedbackField)).toMatchObject(stale);
    board.updateCard(card.id, { feedback: [] }, 'reviewer', 'Cleared fixture feedback');
    const sources = await client.callTool({ name: 'pitchcrew_read_profile', arguments: {} });
    expect(sources.structuredContent).toMatchObject({ profile: expect.arrayContaining(profile) });
    const reason = 'Fixture milestone\u0000with remaining text';
    board.updateCard(card.id, {}, 'reviewer', reason);
    const first = await client.callTool({ name: 'pitchcrew_get_history', arguments: { limit: 2 } });
    const page = first.structuredContent as { events: { id: number }[]; nextCursor: number };
    expect(page.events).toHaveLength(2);
    expect(Buffer.byteLength(JSON.stringify(first.structuredContent))).toBeLessThan(8192);
    expect(page.events[0]).toMatchObject({ message: reason, data: { state: 'awaiting_approval' } });
    expect(JSON.stringify(page.events)).not.toContain('sourceHtml');
    const historic = await client.callTool({
      name: 'pitchcrew_get_history',
      arguments: { eventId: page.events[0]!.id, field: 'data.packet.resume' },
    });
    expect(historic.structuredContent).toEqual({
      field: 'data.packet.resume',
      value: packet.resume,
    });
    const otherCard = board.createCard(cardInput.parse({ company: 'Fictional', title: 'Other' }));
    const otherEvent = board.history(otherCard.id)[0]!;
    const forbidden = await client.callTool({
      name: 'pitchcrew_get_history',
      arguments: { eventId: otherEvent.id, field: 'data.company' },
    });
    expect(forbidden.isError).toBe(true);
    const older = await client.callTool({
      name: 'pitchcrew_get_history',
      arguments: { beforeEventId: page.nextCursor, limit: 2 },
    });
    expect(
      (older.structuredContent as { events: { id: number }[] }).events.every(
        (event) => event.id < page.nextCursor,
      ),
    ).toBe(true);
    expect(
      (await client.callTool({ name: 'pitchcrew_lint_packet', arguments: { packet } }))
        .structuredContent,
    ).toMatchObject({
      problems: [],
      documents: {
        errors: [],
        reports: [
          { name: 'resume.pdf', status: 'verified' },
          { name: 'cover_letter.pdf', status: 'verified' },
        ],
      },
      warnings: [],
      findings: [],
      layout: {
        resumePages: 1,
        coverLetterPages: 1,
        warnings: [],
        fonts: {
          resume: expect.arrayContaining([expect.any(String)]),
          coverLetter: expect.arrayContaining([expect.any(String)]),
        },
      },
    });
    const preview = await client.callTool({
      name: 'pitchcrew_lint_packet',
      arguments: {
        packet: { ...packet, resume: '# Example candidate\n\nBuilt React interfaces.' },
        linePreview: 'resume',
      },
    });
    expect(preview.structuredContent).toMatchObject({
      linePreview: {
        field: 'resume',
        value: [
          { page: 1, text: 'Example candidate' },
          { page: 1, text: 'Built React interfaces.' },
        ],
      },
    });
    const rules = await client.callTool({ name: 'pitchcrew_get_packet_rules', arguments: {} });
    expect(rules.structuredContent).toMatchObject({
      custom: false,
      error: null,
      rules: { version: 1, rules: [{ id: 'resume-length' }, { id: 'cover-letter-length' }] },
      summary: expect.stringContaining('resume-length (error) Resume: at most 650 words.'),
    });
    const long = { ...packet, coverLetter: `${packet.coverLetter} ${'word '.repeat(500)}` };
    expect(
      (await client.callTool({ name: 'pitchcrew_lint_packet', arguments: { packet: long } }))
        .structuredContent,
    ).toMatchObject({
      problems: ['Cover letter exceeds 500 words.'],
      findings: [{ ruleId: 'cover-letter-length', severity: 'error', document: 'coverLetter' }],
    });
    const unsupported = { ...packet, claims: [{ ...packet.claims[0], source: 'missing.md' }] };
    expect(
      (await client.callTool({ name: 'pitchcrew_lint_packet', arguments: { packet: unsupported } }))
        .structuredContent,
    ).toMatchObject({
      problems: expect.arrayContaining([expect.stringContaining('Source does not support')]),
    });
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_export_packet',
          arguments: { approvalId: approval.id },
        })
      ).isError,
    ).toBe(true);
    const approved = board.decideApproval(approval.id, true);
    const currentApproval = await client.callTool({
      name: 'pitchcrew_get_card',
      arguments: { field: 'currentExportApproval' },
    });
    expect(currentApproval.structuredContent).toEqual({
      field: 'currentExportApproval',
      value: {
        id: approved.id,
        packetDigest: approved.digest,
        contextRevision: approved.contextRevision,
        approvedAt: approved.decidedAt,
        status: 'approved',
      },
    });
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_export_packet',
          arguments: { approvalId: approval.id },
        })
      ).isError,
    ).not.toBe(true);
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_export_packet',
          arguments: { approvalId: approval.id },
        })
      ).isError,
    ).toBe(true);
    const disposable = board.createCard(
      cardInput.parse({ company: 'Disposable Fixture', title: 'Engineer' }),
    );
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_list_jobs',
          arguments: { input: { company: 'Disposable' } },
        })
      ).structuredContent,
    ).toMatchObject({ jobs: [{ id: disposable.id, state: 'lead' }], nextOffset: null });

    expect(listed.tools.find(({ name }) => name === 'pitchcrew_list_jobs')?.description).toContain(
      'Each response returns up to 50 jobs.',
    );
    const paginatedIds = Array.from(
      { length: 52 },
      (_, index) =>
        board.createCard(
          cardInput.parse({ company: 'Pagination Fixture', title: `Engineer ${index + 1}` }),
        ).id,
    );
    const listFixtureJobs = (offset = 0) =>
      client.callTool({
        name: 'pitchcrew_list_jobs',
        arguments: { input: { company: 'Pagination Fixture', limit: 100, offset } },
      });
    const firstJobList = await listFixtureJobs();
    expect(firstJobList.isError, JSON.stringify(firstJobList)).not.toBe(true);
    const firstPage = firstJobList.structuredContent as {
      jobs: { id: string }[];
      nextOffset: number;
    };
    expect(firstPage.jobs.map(({ id }) => id)).toEqual(paginatedIds.slice(0, 50));
    expect(firstPage.nextOffset).toBe(50);
    const secondJobList = await listFixtureJobs(firstPage.nextOffset);
    expect(secondJobList.structuredContent).toMatchObject({
      jobs: paginatedIds.slice(50).map((id) => ({ id })),
      nextOffset: null,
    });

    for (const state of ['rejected', 'lead', 'submitted']) {
      const moved = await client.callTool({
        name: 'pitchcrew_change_workflow',
        arguments: { cardId: disposable.id, state, reason: 'Correct fictional board status' },
      });
      expect(moved.isError, JSON.stringify(moved)).not.toBe(true);
      expect(moved.structuredContent).toMatchObject({ card: { id: disposable.id, state } });
    }
    // Corrections require ordinary chat even when the original token is still active.
    const fixtureRun = board.get<import('@pitchcrew/core').Run>('run', 'fixture');
    board.record('run', { ...fixtureRun, mode: 'workflow' }, 'reviewer', 'Fixture workflow');
    const corrected = await client.callTool({
      name: 'pitchcrew_update_job',
      arguments: {
        changes: { company: 'Corrected Fixture' },
        reason: 'User corrected the company',
      },
    });
    expect(corrected.isError, JSON.stringify(corrected)).toBe(true);
    board.record('run', fixtureRun, 'reviewer', 'Fixture chat');
    const savedCorrection = await client.callTool({
      name: 'pitchcrew_update_job',
      arguments: {
        changes: { company: 'Corrected Fixture' },
        reason: 'User corrected the company',
      },
    });
    expect(savedCorrection.isError, JSON.stringify(savedCorrection)).not.toBe(true);
    expect(savedCorrection.structuredContent).toMatchObject({
      card: { id: card.id, company: 'Corrected Fixture', packet },
    });
    const deleted = await client.callTool({
      name: 'pitchcrew_delete_job',
      arguments: { cardId: disposable.id, reason: 'Remove fictional job' },
    });
    expect(deleted.isError, JSON.stringify(deleted)).not.toBe(true);
    expect(deleted.structuredContent).toMatchObject({ ok: true, cardId: disposable.id });
    expect(
      board.list<import('@pitchcrew/core').Card>('card').some((item) => item.id === disposable.id),
    ).toBe(false);
    const batchCards = ['First', 'Second'].map((company) =>
      board.createCard(cardInput.parse({ company: `${company} Batch Fixture`, title: 'Engineer' })),
    );
    const batchInput = { cardIds: batchCards.map((item) => item.id), reason: 'Correct batch' };
    const bulkMoved = await client.callTool({
      name: 'pitchcrew_bulk_move_jobs',
      arguments: { ...batchInput, state: 'offer' },
    });
    expect(bulkMoved.isError, JSON.stringify(bulkMoved)).not.toBe(true);
    expect(bulkMoved.structuredContent).toMatchObject({
      succeeded: 2,
      failed: 0,
      results: batchCards.map((item) => ({ cardId: item.id, ok: true, state: 'offer' })),
    });
    const bulkDeleted = await client.callTool({
      name: 'pitchcrew_bulk_delete_jobs',
      arguments: { ...batchInput, cardIds: [batchCards[0]!.id, disposable.id, batchCards[1]!.id] },
    });
    expect(bulkDeleted.isError, JSON.stringify(bulkDeleted)).not.toBe(true);
    expect(bulkDeleted.structuredContent).toMatchObject({
      succeeded: 2,
      failed: 1,
      results: [
        { cardId: batchCards[0]!.id, ok: true },
        { cardId: disposable.id, ok: false, error: 'card not found.' },
        { cardId: batchCards[1]!.id, ok: true },
      ],
    });
    expect(
      listed.tools.find((tool) => tool.name === 'pitchcrew_bulk_delete_jobs')?.annotations,
    ).toMatchObject({ destructiveHint: true });
    const asked = await client.callTool({
      name: 'pitchcrew_ask_user',
      arguments: {
        question: 'Which achievement?',
        options: [{ id: 'accessibility', label: 'Accessibility' }],
      },
    });
    expect(asked.isError, JSON.stringify(asked)).not.toBe(true);
    expect(asked.structuredContent).toMatchObject({
      question: { roleId: 'reviewer', status: 'pending', question: 'Which achievement?' },
    });
    expect(board.list<import('@pitchcrew/core').UserInputRequest>('user_input')).toHaveLength(1);
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_propose_role_changes',
          arguments: { reason: 'More work', changes: { instructions: 'Continue' } },
        })
      ).isError,
    ).toBe(true);
    daemon.service.capabilities.delete(token);
    expect((await client.callTool({ name: 'pitchcrew_read_profile', arguments: {} })).isError).toBe(
      true,
    );
  } finally {
    await client.close();
    daemon.service.controllers.delete('fixture');
    await daemon.close();
    await rm(directory, { recursive: true, force: true });
  }
});

it('discovers permitted connector tools over stdio and rechecks role permissions on every call', async () => {
  const { vi } = await import('vitest');
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-mcp-test-'));
  isolateRuntimes();
  const reservation = await reservePort();
  const daemon = await createDaemon({
    dev: true,
    ui: false,
    directory,
    port: reservation.port,
    seedSkills: false,
  });
  const client = new Client({ name: 'connector-contract-test', version: '1.0.0' });
  const token = 'fixture-connector-capability';
  const controller = new AbortController();
  const connectorCall = vi
    .spyOn(daemon.service.connectors, 'call')
    .mockResolvedValue({ text: 'Fixture project' });
  try {
    await reservation.listen(daemon.http);
    const current = daemon.service.board.get<Role>('role', 'scout');
    await daemon.service.configureRole('scout', {
      ...current,
      capabilities: { ...defaultCapabilities, github: true, computerUse: true },
    });
    daemon.service.capabilities.set(token, {
      runId: 'connector-fixture',
      cardId: null,
      roleId: 'scout',
    });
    daemon.service.controllers.set('connector-fixture', controller);
    daemon.service.board.record(
      'run',
      {
        id: 'connector-fixture',
        cardId: null,
        roleId: 'scout',
        runtime: 'demo',
        status: 'running',
        message: '',
        startedAt: '',
        finishedAt: null,
      },
      'user',
      'Scoped fixture run',
    );
    vi.spyOn(daemon.service.computer.browsers, 'driver').mockResolvedValue({
      snapshot: async () => ({
        url: 'https://example.com',
        title: 'Fixture browser',
        text: 'Name Apply',
        screenshot: '',
        digest: 'fixture-page',
      }),
      perform: async () => {},
      close: async () => {},
    });
    vi.spyOn(daemon.service.computer, 'tabs').mockResolvedValue({ tabs: [] });
    vi.spyOn(daemon.service.computer, 'wait').mockResolvedValue({ matched: true });
    const inspect = vi
      .spyOn(daemon.service.computer, 'inspect')
      .mockImplementation(async (_runId, options) => ({
        url: 'https://example.com',
        title: 'Fixture browser',
        text: 'Name Apply',
        screenshot: options?.includeImage === false ? '' : 'aW1hZ2U=',
        digest: 'fixture-page',
        elements: options?.references ? [{ ref: 'apply', tag: 'button', name: 'Apply' }] : [],
      }));
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [
          '--import',
          import.meta.resolve('tsx'),
          fileURLToPath(new URL('../src/cli.ts', import.meta.url)),
        ],
        env: { PITCHCREW_DAEMON_URL: daemon.url, PITCHCREW_RUN_TOKEN: token },
        stderr: 'pipe',
      }),
    );
    const listed = (await client.listTools()).tools;
    expect(listed.some((t) => t.name === 'github_read_file')).toBe(true);
    expect(listed.some((t) => t.name.startsWith('gmail_'))).toBe(false);
    expect(
      listed
        .filter((t) => t.name.startsWith('pitchcrew_computer_'))
        .map((t) => t.name)
        .sort(),
    ).toEqual([
      'pitchcrew_computer_execute',
      'pitchcrew_computer_inspect',
      'pitchcrew_computer_request',
      'pitchcrew_computer_tabs',
      'pitchcrew_computer_wait',
    ]);
    const inspected = await client.callTool({
      name: 'pitchcrew_computer_inspect',
      arguments: { includeImage: true },
    });
    expect(inspected.content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'image', mimeType: 'image/jpeg' })]),
    );
    expect(inspected.structuredContent).toMatchObject({ page: { title: 'Fixture browser' } });
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_computer_tabs',
          arguments: { input: { kind: 'list' } },
        })
      ).structuredContent,
    ).toMatchObject({ tabs: [] });
    expect(
      (
        await client.callTool({
          name: 'pitchcrew_computer_wait',
          arguments: { input: { text: 'Apply' } },
        })
      ).structuredContent,
    ).toMatchObject({ matched: true });
    const waitForUser = () =>
      client.callTool({
        name: 'pitchcrew_computer_wait',
        arguments: { input: { manualControl: true, timeoutMs: 100 } },
      });
    const session = daemon.service.computer.browsers.forRole('connector-fixture');
    session.driver = daemon.service.computer.browsers.driver('connector-fixture');
    session.info.status = 'open';
    const captures = inspect.mock.calls.length;
    expect((await waitForUser()).structuredContent).toMatchObject({
      matched: false,
      timedOut: true,
    });
    expect(session.info.manual).toBe(false);
    const lease = daemon.service.computer.takeControl('connector-fixture');
    expect((await waitForUser()).structuredContent).toMatchObject({
      matched: true,
      status: 'manual',
    });
    expect(session.info.manual).toBe(true);
    expect(inspect).toHaveBeenCalledTimes(captures);
    expect(daemon.service.computer.wait).toHaveBeenCalledTimes(1);
    await daemon.service.computer.returnControl('connector-fixture', lease);
    const requested = await client.callTool({
      name: 'pitchcrew_computer_request',
      arguments: { input: { kind: 'click', selector: '#submit' }, reason: 'Submit fictional form' },
    });
    expect(requested.structuredContent).toMatchObject({
      approval: { status: 'pending', runId: 'connector-fixture' },
    });
    expect(requested.content).toEqual([expect.objectContaining({ type: 'text' })]);
    const approvalId = (requested.structuredContent as { approval: ComputerApproval }).approval.id;
    expect(
      daemon.service.board.get<ComputerApproval>('computer_approval', approvalId).page.screenshot,
    ).toBe('aW1hZ2U=');
    daemon.service.computer.decide(approvalId, true);
    const executed = await client.callTool({
      name: 'pitchcrew_computer_execute',
      arguments: { approvalId },
    });
    expect(executed.content).toEqual([expect.objectContaining({ type: 'text' })]);
    expect(executed.structuredContent).toMatchObject({
      status: 'consumed',
      page: { text: 'Name Apply', digest: 'fixture-page', elements: [{ ref: 'apply' }] },
    });
    expect(inspect).toHaveBeenLastCalledWith('connector-fixture', {
      includeImage: false,
      references: true,
    });
    expect(listed.find((t) => t.name === 'github_read_file')?.annotations).toMatchObject({
      readOnlyHint: true,
      openWorldHint: true,
    });
    const input = { owner: 'fixture', repo: 'portfolio', path: 'README.md' };
    expect(
      (await client.callTool({ name: 'github_read_file', arguments: input })).structuredContent,
    ).toMatchObject({ text: 'Fixture project' });
    expect(connectorCall).toHaveBeenCalledWith('github_read_file', input, controller.signal);
    const discovery = await client.callTool({ name: 'pitchcrew_list_connectors', arguments: {} });
    expect(discovery.structuredContent).toMatchObject({
      connectors: [expect.objectContaining({ id: 'github', connected: false })],
    });
    const post = async (action: string, tool: string) =>
      fetch(`${daemon.url}/api/agent`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ action, tool, input: {} }),
      });
    expect((await post('connector', 'gmail_search_messages')).status).toBe(400);
    expect((await post('connector', 'github_create_issue')).status).toBe(400);
    expect((await post('connect_github', 'github_read_file')).status).toBe(400);
    expect(connectorCall).toHaveBeenCalledTimes(1);
    // Emulate revocation in stored settings to prove a discovered tool cannot bypass a current permission check.
    daemon.service.board.record(
      'role',
      { ...current, capabilities: { ...defaultCapabilities, manageWorkflow: false } },
      'user',
      'Disabled GitHub fixture access',
    );
    expect((await client.callTool({ name: 'github_read_file', arguments: input })).isError).toBe(
      true,
    );
    expect(connectorCall).toHaveBeenCalledTimes(1);
    for (const [name, args] of [
      ['pitchcrew_list_jobs', {}],
      [
        'pitchcrew_update_job',
        { changes: { company: 'Corrected Fixture' }, reason: 'User correction' },
      ],
      ['pitchcrew_change_workflow', { state: 'lead', reason: 'Reopen' }],
      ['pitchcrew_delete_job', { reason: 'Remove' }],
      ['pitchcrew_bulk_move_jobs', { cardIds: [randomUUID()], state: 'lead', reason: 'Reopen' }],
      ['pitchcrew_bulk_delete_jobs', { cardIds: [randomUUID()], reason: 'Remove' }],
    ] as const)
      expect((await client.callTool({ name, arguments: args })).isError).toBe(true);
    expect(
      (await client.callTool({ name: 'pitchcrew_computer_inspect', arguments: {} })).isError,
    ).toBe(true);
    for (const [name, input] of [
      ['pitchcrew_computer_tabs', { kind: 'list' }],
      ['pitchcrew_computer_wait', { text: 'Apply' }],
      ['pitchcrew_computer_wait', { manualControl: true }],
    ] as const)
      expect((await client.callTool({ name, arguments: { input } })).isError).toBe(true);
    controller.abort();
    expect(
      (await client.callTool({ name: 'pitchcrew_list_connectors', arguments: {} })).isError,
    ).toBe(true);
  } finally {
    connectorCall.mockRestore();
    vi.restoreAllMocks();
    daemon.service.controllers.delete('connector-fixture');
    daemon.service.capabilities.delete(token);
    await client.close();
    await daemon.close();
    expect(resolve(directory).startsWith(resolve(tmpdir(), 'pitchcrew-mcp-test-'))).toBe(true);
    await rm(directory, { recursive: true, force: true });
  }
});
