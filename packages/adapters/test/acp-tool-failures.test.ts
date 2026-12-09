import type { RuntimeActivity } from '@pitchcrew/core';
import { fileURLToPath } from 'node:url';
import { afterEach, expect, it, vi } from 'vitest';
import { runAcpText } from '../src/acp.ts';
import { cleanup, contextFor } from './helpers/runtime.ts';

afterEach(cleanup);

it('gives a headless ACP run without onActivity only the closed words of each failed call', async () => {
  const onToolFailure = vi.fn();
  // The fixture's calls: a Pitchcrew call the daemon answered, one the MCP server rejected, and
  // a native command whose failure repeats the run token.
  const context = { ...(await contextFor('kiro-cli', 'tool-calls')), onToolFailure };
  await runAcpText(
    process.execPath,
    [fileURLToPath(new URL('./fixtures/acp-cli.ts', import.meta.url))],
    context,
    'Fixture prompt',
  );
  expect(onToolFailure).toHaveBeenCalledWith({
    reason: 'invalid_input',
    tool: 'pitchcrew_save_memory',
    kind: 'edit',
  });
  expect(onToolFailure).toHaveBeenCalledWith({ reason: 'tool_error', kind: 'command' });
  expect(JSON.stringify(onToolFailure.mock.calls)).not.toMatch(/PRIVATE_ARG|fictional-token/);
});

it('streams live phases and steps for an ACP workflow run with onActivity', async () => {
  const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
  const onPhase = vi.fn<(phase: string) => void>();
  const context = { ...(await contextFor('kiro-cli', 'tool-calls')), onActivity, onPhase };
  await runAcpText(
    process.execPath,
    [fileURLToPath(new URL('./fixtures/acp-cli.ts', import.meta.url))],
    context,
    'Fixture prompt',
  );
  expect(onPhase).toHaveBeenCalledWith('Starting runtime…');
  expect(onPhase).toHaveBeenCalledWith('Waiting for response…');
  expect(onActivity).toHaveBeenCalledWith(
    expect.objectContaining({ kind: 'tool', status: 'failed' }),
  );
});

it('appends ACP thought chunks into one thinking step', async () => {
  const onActivity = vi.fn<(entry: RuntimeActivity) => void>();
  const script = `let b='';process.stdin.on('data',(c)=>{b+=c;let n;while((n=b.indexOf('\\n'))>=0){const line=b.slice(0,n);b=b.slice(n+1);if(!line.trim())continue;const m=JSON.parse(line);const s=(o)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...o})+'\\n');if(m.id===1)s({id:1,result:{protocolVersion:1}});else if(m.id===2)s({id:2,result:{sessionId:'s'}});else if(m.id===3){const t=(text)=>s({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_thought_chunk',content:{type:'text',text}}}});t('alpha-');t('beta');s({method:'session/update',params:{sessionId:'s',update:{sessionUpdate:'agent_message_chunk',content:{type:'text',text:'ok'}}}});s({id:3,result:{stopReason:'end_turn'}});}}});`;
  const context = { ...(await contextFor('kiro-cli')), onActivity };
  await expect(
    runAcpText(process.execPath, ['--eval', script], context, 'Fixture prompt'),
  ).resolves.toBe('ok');
  expect(
    onActivity.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.kind === 'reasoning')
      .map((entry) => entry.text),
  ).toEqual(['alpha-', 'alpha-beta', 'alpha-beta']);
});
