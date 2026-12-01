import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { expect, it, vi } from 'vitest';
import { registerQualityTools } from '../src/tools/quality.ts';

it('accepts chat-length correction fields and explains how to fix oversized fields', async () => {
  const server = new McpServer({ name: 'fixture', version: '1.0.0' });
  const client = new Client({ name: 'pitchcrew-quality-test', version: '1.0.0' });
  const call = vi.fn(async () => ({
    content: [{ type: 'text' as const, text: 'Queued' }],
    structuredContent: { taskId: 'fixture-task' },
  }));
  registerQualityTools(server, call);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  await client.connect(clientSide);
  const input = {
    action: 'writing_correct',
    messageId: randomUUID(),
    quote: 'q'.repeat(8000),
    preference: 'p'.repeat(8000),
    scope: 'resume',
    writerId: 'writer',
  };
  const correct = (fields: Partial<typeof input> = {}) =>
    client.callTool({
      name: 'pitchcrew_application_quality',
      arguments: { input: { ...input, ...fields } },
    });
  try {
    expect(await correct()).toMatchObject({ content: [{ text: 'Queued' }] });
    expect(call).toHaveBeenCalledWith('quality', { input });
    expect(await correct({ quote: input.quote + 'q' })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('Ask the user for a shorter complete brief') }],
    });
    expect(await correct({ preference: input.preference + 'p' })).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('Keep the full rewrite brief in quote') }],
    });
    expect(call).toHaveBeenCalledTimes(1);
  } finally {
    await client.close();
  }
});
