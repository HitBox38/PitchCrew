import { registerDeepReviewTools } from './tools/deep-reviews.ts';
import { registerQualityTools } from './tools/quality.ts';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createAgentClient } from './tools/client.ts';
import { registerComputerTools } from './tools/computer.ts';
import { registerConnectorsTools } from './tools/connectors.ts';
import { registerCrewTools } from './tools/crew.ts';
import { registerPacketTools } from './tools/packet.ts';
import { registerProfileTools } from './tools/profile.ts';
import { registerPipelineTools } from './tools/pipeline.ts';
import { registerRoutineTools } from './tools/routines.ts';
import { registerTrackingTools } from './tools/tracking.ts';
import { registerJobSourceTools } from './tools/job-sources.ts';
import { registerApplicationInputTools } from './tools/application-input.ts';
import { registerLinkedInTools } from './tools/linkedin.ts';
import { registerDiagnosticTools } from './tools/diagnostics.ts';
import { registerSkillTools } from './tools/skills.ts';
import { rolePatch, type Run } from '@pitchcrew/core';

const url = process.env.PITCHCREW_DAEMON_URL;
const token = process.env.PITCHCREW_RUN_TOKEN;
if (!url || !token || new URL(url).hostname !== '127.0.0.1')
  throw new Error('A loopback daemon URL and scoped run capability are required.');
const server = new McpServer({ name: 'pitchcrew-mcp-server', version: '0.1.0' });
const call = createAgentClient(url, token);

const execution = await call('execution_access');
if (execution.isError || !execution.structuredContent)
  throw new Error('Cannot verify the scoped execution purpose.');
const purpose = execution.structuredContent?.purpose;
const isolated = ['application-draft', 'application-review', 'fit', 'packet-evaluation'].includes(
  String(purpose),
);
if (purpose === 'source-extraction') {
  // Required MCP clients discover tools even for runs with no callable actions.
  // McpServer only installs discovery when a tool is registered.
  server.server.registerCapabilities({ tools: {} });
  server.server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [] }));
} else {
  registerDiagnosticTools(server, call);
  registerPacketTools(
    server,
    call,
    isolated,
    execution.structuredContent.reviewMode === 'subagent',
    execution.structuredContent.requestExportApproval === true,
  );
  if (execution.structuredContent.readSkills === true) registerSkillTools(server, call);

  if (isolated) {
    if (!['subagent', 'budget'].includes(String(execution.structuredContent.reviewMode)))
      registerApplicationInputTools(server, call, purpose as Run['purpose']);
    if (execution.structuredContent.reviewMode)
      registerDeepReviewTools(
        server,
        call,
        execution.structuredContent.reviewMode as 'parent' | 'subagent' | 'writer' | 'budget',
      );
  } else {
    const delegate = execution.structuredContent.delegate === true;
    registerCrewTools(server, call, { delegate });
    registerQualityTools(server, call);
    registerLinkedInTools(server, call);
    if (!delegate) registerDeepReviewTools(server, call);
    registerRoutineTools(server, call);
    registerProfileTools(server, call);
    registerTrackingTools(server, call);
    const permissions = rolePatch.shape.capabilities
      .unwrap()
      .partial()
      .safeParse(execution.structuredContent.toolPermissions);
    if (permissions.success) {
      registerPipelineTools(server, call, permissions.data);
      registerJobSourceTools(server, call, permissions.data);
      registerComputerTools(
        server,
        call,
        permissions.data,
        execution.structuredContent.checkJobPostings === true,
      );
      registerConnectorsTools(server, call, permissions.data);
    }
  }
}

await server.connect(new StdioServerTransport());
