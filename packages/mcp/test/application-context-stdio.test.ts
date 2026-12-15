import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import {
  cardInput,
  defaultCapabilities,
  type Role,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it } from 'vitest';
import { cleanup, setup } from '../../orchestrator/test/helpers/daemon.ts';
import { confirmFixtureJob } from '../../board/test/fixtures/application-context.ts';

afterEach(cleanup);
it('exposes no extraction tools and only application-scoped drafting/review tools over real stdio', async () => {
  const { daemon } = await setup();
  const name = 'fictional-review-evidence.md';
  const evidence = 'A fictional project outcome. '.repeat(900);
  await daemon.service.saveProfile(name, evidence);
  const shortNote = { name: 'summary.md', content: 'Fictional résumé.' };
  await daemon.service.saveProfile(shortNote.name, shortNote.content);
  const writer = daemon.service.board.get<Role>('role', 'writer');
  daemon.service.board.record(
    'role',
    {
      ...writer,
      capabilities: { ...defaultCapabilities, ...writer.capabilities, discoverJobs: true },
    },
    'user',
    'Enable discovery to verify isolated runs cannot import job sources',
  );
  const card = daemon.service.board.createCard(
    cardInput.parse({ company: 'Fixture', title: 'Engineer', description: 'RAW-HIDDEN-DIRECTIVE' }),
  );
  confirmFixtureJob(daemon.service.board, card.id);
  for (const purpose of [
    'source-extraction',
    'application-draft',
    'application-review',
    'fit',
    'packet-evaluation',
  ] as const) {
    const id = `stdio-${purpose}`;
    const run: Run = {
      id,
      purpose,
      roleId: 'writer',
      cardId: card.id,
      runtime: 'demo',
      mode: 'workflow',
      contextRevision: daemon.service.board.get<import('@pitchcrew/core').Card>('card', card.id)
        .applicationContext!.revision,
      status: 'running',
      message: 'Fixture',
      startedAt: '',
      finishedAt: null,
    };
    daemon.service.board.record('run', run, 'user', 'Fictional execution purpose');
    daemon.service.controllers.set(id, new AbortController());
    daemon.service.capabilities.set(id, { runId: id, cardId: card.id, roleId: 'writer' });
    const client = new Client({ name: 'application-scope-test', version: '1.0.0' });
    try {
      await client.connect(
        new StdioClientTransport({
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
            PITCHCREW_RUN_TOKEN: id,
          },
          stderr: 'pipe',
        }),
      );
      if (purpose === 'source-extraction') {
        // Required MCP clients discover tools before starting a model turn.
        // An empty extractor must answer discovery without exposing any actions.
        expect(await client.listTools()).toEqual({ tools: [] });
        expect(client.getServerCapabilities()?.tools).toEqual({});
        await expect(
          client.callTool({ name: 'pitchcrew_read_profile', arguments: {} }),
        ).rejects.toThrow('Method not found');
      } else {
        const tools = (await client.listTools()).tools;
        const names = tools.map((tool) => tool.name);
        if (purpose === 'application-review') {
          const readSource = (args: { name?: string; cursor?: string }) =>
            client.callTool({ name: 'pitchcrew_read_profile', arguments: args });
          const index = await readSource({});
          expect(index.structuredContent).toMatchObject({
            files: expect.arrayContaining([
              { name, bytes: Buffer.byteLength(evidence) },
              { name: shortNote.name, bytes: Buffer.byteLength(shortNote.content) },
            ]),
          });
          expect((await readSource({ name: shortNote.name })).structuredContent).toEqual({
            field: shortNote.name,
            value: shortNote.content,
          });
          let content = '';
          let evidenceCursor: string | null = null;
          do {
            const response = await readSource({
              name,
              ...(evidenceCursor ? { cursor: evidenceCursor } : {}),
            });
            const page = response.structuredContent as { text: string; nextCursor: string | null };
            expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(8192);
            content += page.text;
            evidenceCursor = page.nextCursor;
          } while (evidenceCursor);
          expect(content).toBe(evidence);
          expect((await readSource({ name: '../outside.md' })).isError).toBe(true);
        }
        const ask = tools.find((tool) => tool.name === 'pitchcrew_ask_user')!;
        if (['fit', 'packet-evaluation'].includes(purpose)) {
          expect(ask.inputSchema.properties).not.toHaveProperty('applicationRequirementId');
          expect(ask.inputSchema.properties).not.toHaveProperty('personalApplicationAnswer');
          expect(ask.description).toContain('assessment');
          expect(ask.description).toContain('without applicationRequirementId');
          const questions = daemon.service.board.list('user_input').length;
          const rejected = await client.callTool({
            name: 'pitchcrew_ask_user',
            arguments: { question: 'Which location?', applicationRequirementId: 'location' },
          });
          expect(rejected.isError).toBe(true);
          expect(daemon.service.board.list('user_input')).toHaveLength(questions);
        } else {
          expect(ask.inputSchema.properties).toHaveProperty('applicationRequirementId');
          expect(ask.inputSchema.properties).toHaveProperty('personalApplicationAnswer');
          expect(ask.description).toContain('confirmed personal requirement');
        }
        expect(names.sort()).toEqual(
          [
            'pitchcrew_ask_user',
            'pitchcrew_get_card',
            'pitchcrew_get_packet_rules',
            'pitchcrew_lint_packet',
            'pitchcrew_notify_user',
            'pitchcrew_report_technical_problem',
            'pitchcrew_read_profile',
          ].sort(),
        );
        const result = await client.callTool({ name: 'pitchcrew_get_card', arguments: {} });
        expect(result.isError).not.toBe(true);
        expect(JSON.stringify(result)).not.toContain('RAW-HIDDEN-DIRECTIVE');
        for (const field of ['sourceHtml', 'constructor.name']) {
          const hidden = await client.callTool({
            name: 'pitchcrew_get_card',
            arguments: { field },
          });
          expect(hidden.isError).toBe(true);
        }
        const report = await client.callTool({
          name: 'pitchcrew_report_technical_problem',
          arguments: {
            area: 'documents',
            kind: 'bug',
            summary: 'Document preview fails to open',
            expected: 'Open the generated preview.',
            actual: 'Preview remains unavailable.',
            steps: 'Generate a document, then open its preview.',
          },
        });
        expect(report.isError).not.toBe(true);
        expect(report.structuredContent).toEqual({ ok: true, duplicate: false });
      }
      if (purpose !== 'source-extraction') {
        const forbidden = await client.callTool({ name: 'pitchcrew_get_history', arguments: {} });
        expect(forbidden.isError).toBe(true);
      }
      await expect(
        daemon.service.agentCall(id, 'check_linkedin_draft', {
          input: { fields: [{ field: 'headline', text: 'Fictional headline' }] },
        }),
      ).rejects.toThrow();
      if (purpose === 'application-draft') {
        const question = await client.callTool({
          name: 'pitchcrew_ask_user',
          arguments: {
            question: 'Where are you currently located?',
            personalApplicationAnswer: true,
          },
        });
        expect(question.isError).not.toBe(true);
        expect(daemon.service.board.list<UserInputRequest>('user_input')).toEqual([
          expect.objectContaining({
            runId: id,
            personalApplicationAnswer: true,
            applicationContextRevision: run.contextRevision,
          }),
        ]);
      }
    } finally {
      await client.close();
      daemon.service.controllers.delete(id);
      daemon.service.capabilities.delete(id);
      daemon.service.board.record(
        'run',
        { ...run, status: 'completed' },
        'user',
        'Finished fixture',
      );
    }
  }
});
