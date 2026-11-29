import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AgentCapabilities } from '@pitchcrew/core';
import { connectorTools } from '../connectors/tools.ts';
import type { AgentCall } from './client.ts';
import { readOnly } from './constants.ts';

export const registerConnectorsTools = (
  server: McpServer,
  call: AgentCall,
  permissions: Partial<AgentCapabilities>,
) => {
  for (const [name, tool] of Object.entries(connectorTools)) {
    if (permissions[tool.permission] !== true) continue;
    server.registerTool(
      name,
      {
        description: tool.description,
        inputSchema: tool.schema,
        annotations: { ...readOnly, openWorldHint: true },
      },
      (input: Record<string, unknown>) => call('connector', { tool: name, input }),
    );
  }
};
