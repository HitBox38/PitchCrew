// A fixture Pi CLI for the packaged runtime check. The bundled daemon launches it for one chat
// turn with a real scoped run grant. It starts Pitchcrew's MCP server from the MCP config the
// daemon wrote, completes the stdio handshake, calls the packet check and attachment tools,
// writes aggregate evidence next to itself and answers in Pi's event format. No network, no
// model and no credentials. Plain JavaScript: Node does not strip types under node_modules.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
if (args.includes('--version')) {
  console.log('1.0.0');
  process.exit(0);
}
if (args.includes('--list-models')) {
  console.log('No models available');
  process.exit(0);
}
const here = dirname(fileURLToPath(import.meta.url));
const evidence = join(here, 'evidence.json');
const marker = 'Attachment manifest (local run copies): ';

const run = async () => {
  let prompt = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) prompt += chunk;
  const manifest = JSON.parse(prompt.slice(prompt.lastIndexOf(marker) + marker.length).trim());
  const config = JSON.parse(readFileSync(join(process.env.PI_CODING_AGENT_DIR, 'mcp.json'), 'utf8'))
    .mcpServers.pitchcrew;
  const packet = JSON.parse(readFileSync(join(here, 'packet.json'), 'utf8'));
  const server = spawn(config.command, config.args, {
    env: { ...process.env, ...config.env },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
  });
  const pending = new Map();
  let buffer = '';
  server.stdout.setEncoding('utf8');
  server.stdout.on('data', (chunk) => {
    buffer += chunk;
    for (let end; (end = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      const message = JSON.parse(line);
      pending.get(message.id)?.(message);
      pending.delete(message.id);
    }
  });
  const exited = new Promise((_resolve, reject) =>
    server.once('exit', (code) => reject(new Error(`The MCP server exited (${code}).`))),
  );
  let id = 0;
  const request = (method, params) => {
    const current = ++id;
    const answer = new Promise((resolve) => pending.set(current, resolve));
    server.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: current, method, params })}\n`);
    return Promise.race([answer, exited]);
  };
  const tool = async (name, input) => {
    const { result, error } = await request('tools/call', { name, arguments: input });
    if (error || result.isError) throw new Error(`${name} failed.`);
    return result.structuredContent;
  };
  try {
    const initialized = await request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'packaged-runtime-fixture', version: '1' },
    });
    server.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );
    const tools = (await request('tools/list', {})).result.tools.map((item) => item.name);
    const lint = await tool('pitchcrew_lint_packet', { packet });
    const [file] = manifest;
    const attachment = await tool('pitchcrew_read_chat_attachment', {
      messageId: file.messageId,
      attachmentId: file.id,
    });
    writeFileSync(
      evidence,
      JSON.stringify({
        server: initialized.result?.serverInfo?.name,
        tools,
        // Verification messages are fixed product text; they say why a document failed.
        documents: lint.documents.reports.map(({ name, status, findings }) => ({
          name,
          status,
          errors: findings.filter((f) => f.severity === 'error').map((f) => f.message),
        })),
        findings: lint.findings.map((finding) => finding.ruleId),
        attachmentHebrew: attachment.text.includes('עברית'),
      }),
    );
  } finally {
    server.kill();
  }
};

try {
  await run();
  const reply = JSON.stringify({ reply: 'Fixture checks finished.' });
  console.log(
    JSON.stringify({
      type: 'agent_end',
      messages: [
        { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: reply }] },
      ],
    }),
  );
} catch (error) {
  writeFileSync(evidence, JSON.stringify({ error: String(error?.message ?? error) }));
  console.log(JSON.stringify({ type: 'error' }));
  process.exitCode = 1;
}
