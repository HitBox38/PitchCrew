import {
  nativeFailureReason,
  preGatewayFailure,
  type ActivityToolKind,
  type ToolFailureReason,
} from '@pitchcrew/core';
import {
  asRecord,
  asString,
  commandLine,
  displayPath,
  displayUrl,
  planProgress,
  type NativeToolEvent,
  type NativeToolFinish,
  type NativeToolParser,
  type NativeToolStart,
} from '../activity/native-tools.ts';

type Args = Record<string, unknown>;
type Call = Pick<NativeToolStart, 'kind' | 'detail' | 'pitchcrew'>;
type Outcome = Omit<NativeToolFinish, 'phase' | 'callId'>;
type Describe = (args: Args, cwd: string) => string | undefined;

const command: Describe = (args) => {
  const value = asString(args.CommandLine) ?? asString(args.command);
  return value && commandLine(value);
};
const filePath =
  (...keys: string[]): Describe =>
  (args, cwd) => {
    for (const key of keys) {
      const value = asString(args[key]);
      if (value) return displayPath(value, cwd);
    }
    return undefined;
  };
const search: Describe = (args, cwd) => {
  const pattern = asString(args.Query) ?? asString(args.Pattern) ?? asString(args.pattern);
  const directory = asString(args.SearchPath) ?? asString(args.SearchDirectory);
  return pattern && (directory ? `${pattern} in ${displayPath(directory, cwd)}` : pattern);
};
const url: Describe = (args) => {
  const value = asString(args.Url) ?? asString(args.url);
  return value && displayUrl(value);
};

/** Built-in Antigravity CLI tools. */
const builtIns: Record<string, [ActivityToolKind, Describe?]> = {
  run_command: ['command', command],
  read_file: ['read', filePath('Path', 'AbsolutePath', 'file_path')],
  view_file: ['read', filePath('AbsolutePath', 'Path', 'file_path')],
  list_dir: ['read', filePath('DirectoryPath', 'Path')],
  find_by_name: ['search', search],
  grep_search: ['search', search],
  write_file: ['edit', filePath('Path', 'TargetFile', 'file_path')],
  write_to_file: ['edit', filePath('TargetFile', 'Path', 'file_path')],
  edit_file: ['edit', filePath('Path', 'TargetFile', 'file_path')],
  replace_file_content: ['edit', filePath('TargetFile', 'Path')],
  multi_replace_file_content: ['edit', filePath('TargetFile', 'Path')],
  read_url_content: ['fetch', url],
  search_web: ['web_search', (args) => asString(args.query)],
  update_steps: ['todo', (args) => planProgress(args.steps, (step) => step.status === 'done')],
  invoke_subagent: ['agent'],
  ask_question: ['ask'],
};

const pitchcrewPrefix = 'mcp_pitchcrew_';

const describe = (name: string, args: Args, cwd: string): Call => {
  if (name === 'call_mcp_tool') {
    const server = asString(args.ServerName);
    const tool = asString(args.ToolName);
    if (server === 'pitchcrew' && tool) return { kind: 'mcp', pitchcrew: tool };
    return {
      kind: 'mcp',
      detail: server && tool ? `${server}_${tool}` : (tool ?? server),
    };
  }
  if (name.startsWith(pitchcrewPrefix))
    return { kind: 'mcp', pitchcrew: name.slice(pitchcrewPrefix.length) };
  if (Object.hasOwn(builtIns, name)) {
    const [kind, detail] = builtIns[name];
    return { kind, detail: detail?.(args, cwd) };
  }
  return name.startsWith('mcp_') ? { kind: 'mcp', detail: name.slice(4) } : { kind: 'other' };
};

const refusals: Record<string, ToolFailureReason> = {
  permission_denied: 'not_allowed',
  policy_violation: 'not_allowed',
  not_allowed: 'not_allowed',
  tool_not_found: 'not_found',
  tool_not_registered: 'not_found',
  invalid_arguments: 'invalid_input',
  invalid_tool_params: 'invalid_input',
};

const failure = (error: Args | undefined, isPitchcrew: boolean): Outcome => {
  const type = asString(error?.type);
  const message = asString(error?.message);
  if (type && Object.hasOwn(refusals, type))
    return { failed: true, reason: message, failure: refusals[type], preGateway: true };
  if (isPitchcrew) {
    if (message && preGatewayFailure(message))
      return { failed: true, failure: nativeFailureReason(message), preGateway: true };
    return { failed: true, failure: 'tool_error', preGateway: false };
  }
  return { failed: true, reason: message };
};

/**
 * Antigravity CLI's stream-json emits `step_update` events with `step_type: "tool"` and
 * `state: "ACTIVE"` / `"DONE"`. A step can arrive directly as `DONE`, in which case both start
 * and finish events are emitted in order.
 */
export const antigravityCliTools: NativeToolParser = ({ cwd }) => {
  const started = new Map<string, boolean>();
  return (event) => {
    if (event.event !== 'step_update') return [];
    const step = asRecord(event.step_update);
    if (!step || step.step_type !== 'tool') return [];
    const index = step.step_index;
    const callId = typeof index === 'number' || typeof index === 'string' ? String(index) : '';
    if (!callId) return [];
    const info = asRecord(step.tool_info);
    const name = asString(step.tool_name) ?? asString(info?.name);
    const args = asRecord(info?.parameters) ?? {};
    const state = asString(step.state);
    const out: NativeToolEvent[] = [];
    if (!started.has(callId)) {
      if (!name) return [];
      const described = describe(name, args, cwd);
      if (started.size >= 256) {
        const oldest = started.keys().next().value;
        if (oldest !== undefined) started.delete(oldest);
      }
      started.set(callId, Boolean(described.pitchcrew));
      out.push({ phase: 'start', callId, ...described });
    }
    if (state === 'DONE') {
      const isPitchcrew = started.get(callId) ?? false;
      started.delete(callId);
      const error = asRecord(info?.error);
      out.push(
        error
          ? { phase: 'finish', callId, ...failure(error, isPitchcrew) }
          : { phase: 'finish', callId, failed: false },
      );
    }
    return out;
  };
};
