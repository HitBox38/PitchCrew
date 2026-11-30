import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { browserModeLabels, browserModeOrder, defaultCapabilities } from '@pitchcrew/core';
import { afterEach, expect, it, vi } from 'vitest';
import { createExternalMcpServer } from '../src/external/server.ts';
import { registerComputerTools } from '../src/tools/computer.ts';

const clients: Client[] = [];
afterEach(async () => {
  await Promise.all(clients.splice(0).map((client) => client.close()));
});

const connect = async (server: McpServer) => {
  const client = new Client({ name: 'pitchcrew-description-test', version: '1.0.0' });
  clients.push(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
};

it('tells agents Full access approves browser actions including submission', async () => {
  const server = new McpServer({ name: 'fixture', version: '1.0.0' });
  registerComputerTools(server, vi.fn(), { ...defaultCapabilities, computerUse: true });
  const { tools } = await (await connect(server)).listTools();
  const description = (name: string) => tools.find((tool) => tool.name === name)?.description;
  const request = description('pitchcrew_computer_request') ?? '';
  for (const mode of browserModeOrder)
    expect(request).toMatch(new RegExp(`\\b${browserModeLabels[mode]}\\b`));
  expect(request).toContain(
    'Full access automatically approves every valid browser action, including sending and submitting',
  );
  expect(request).toContain('The other modes ask before an action marked purpose submission');
  expect(request).toContain('Detecting unmarked sending is best effort');
  expect(request).toContain("Only send, post or submit as part of the user's request");
  expect(request).toContain('mark the final submission click or Enter with purpose submission');
  expect(request).toContain('never infer approval from the mode');
  expect(request).not.toMatch(/clicks, keys, dialogs and submissions still ask/i);
  expect(description('pitchcrew_computer_execute')).toContain(
    'An action the server approved on its own runs at once',
  );
});

it('tells external apps that the crew runs they start browse in Supervised mode', async () => {
  const client = await connect(createExternalMcpServer(vi.fn(), true));
  expect(client.getInstructions()).toContain('browse in Supervised mode');
  const { tools } = await client.listTools();
  expect(tools.find((tool) => tool.name === 'pitchcrew_send_message')?.description).toContain(
    'runs started this way browse in Supervised mode',
  );
});
