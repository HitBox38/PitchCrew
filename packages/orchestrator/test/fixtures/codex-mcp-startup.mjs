import { appendFileSync, existsSync } from 'node:fs';

const mode = process.env.PITCHCREW_MCP_STARTUP_FIXTURE;
const first = !existsSync('launches');
appendFileSync('launches', 'launch\n');
for await (const _chunk of process.stdin) {
  // Wait for the prompt before returning the native CLI's output.
}

if (mode === 'success' || (mode === 'transient' && !first)) {
  console.log(JSON.stringify({ type: 'turn.started' }));
  console.log(
    JSON.stringify({
      type: 'item.completed',
      item: { type: 'agent_message', text: JSON.stringify({ reply: 'Fixture reply.' }) },
    }),
  );
} else {
  if (mode === 'started') console.log(JSON.stringify({ type: 'turn.started' }));
  const reason =
    mode === 'permanent'
      ? 'handshaking with MCP server failed: connection closed'
      : 'timed out handshaking with MCP server after 29.9999977s: deadline has elapsed';
  console.error(
    `Fatal error: Failed to initialize session: required MCP servers failed to initialize: pitchcrew: ${reason} (code -32603)`,
  );
  process.exitCode = 1;
}
