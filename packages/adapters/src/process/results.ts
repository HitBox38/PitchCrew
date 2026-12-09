import type { RunContext, RunResult } from '@pitchcrew/core';
import { chatResultSchema, runResultSchema, workflowSeat } from '@pitchcrew/core';

/** Why a workflow result was rejected; never carries runtime output or values. */
type ResultProblem = 'missing' | 'invalid_json' | 'schema' | 'wrong_role';

// Field names come from Pitchcrew's own result schema. Anything else (including keys a runtime
// invented) is never echoed, so a diagnostic cannot carry provider output into run history.
const knownFields = new Set([
  'role',
  'changeSummary',
  'fit',
  'reasons',
  'packetFit',
  'score',
  'packet',
  'resume',
  'coverLetter',
  'formAnswers',
  'note',
  'claims',
  'claim',
  'source',
  'quote',
  'changes',
  'passed',
  'feedback',
  'suggestions',
  'assessment',
  'summary',
  'highlights',
  'limitations',
  'nextSteps',
  'packetFeedback',
  'perspectives',
  'perspective',
  'verdict',
  'rationale',
  'weakestLine',
  'interviewQuestions',
  'findings',
  'severity',
  'reason',
  'correction',
]);
const maxFields = 4;

interface ResultIssue {
  code: string;
  path: readonly PropertyKey[];
  origin?: string;
  minimum?: unknown;
}
/** A rejected field and a fixed reason word; neither carries the rejected value. */
interface RejectedField {
  name: string;
  reason: string;
}

const valueAt = (data: unknown, path: readonly PropertyKey[]) =>
  path.reduce<unknown>(
    (value, key) =>
      value && typeof value === 'object' ? (value as Record<PropertyKey, unknown>)[key] : undefined,
    data,
  );
const lengthChecked = (origin?: string) => origin === 'string' || origin === 'array';
const issueReason = (issue: ResultIssue, data: unknown) => {
  if (issue.code === 'invalid_type')
    return valueAt(data, issue.path) == null ? 'missing' : 'wrong type';
  if (issue.code === 'too_big') return lengthChecked(issue.origin) ? 'too long' : 'out of range';
  if (issue.code !== 'too_small') return 'invalid';
  if (!lengthChecked(issue.origin)) return 'out of range';
  return issue.minimum === 1 ? 'empty' : 'too short';
};

/** Dotted schema paths for rejected fields, dropping array indexes and unknown keys. */
const rejectedFields = (error: { issues: readonly ResultIssue[] }, data: unknown) => {
  const fields = new Map<string, string>();
  for (const issue of error.issues) {
    if (issue.code === 'unrecognized_keys') continue;
    const names = issue.path.filter((part): part is string => typeof part === 'string');
    if (!names.length || !names.every((name) => knownFields.has(name))) continue;
    const name = names.join('.');
    if (!fields.has(name)) fields.set(name, issueReason(issue, data));
  }
  return [...fields].slice(0, maxFields).map(([name, reason]): RejectedField => ({ name, reason }));
};

const detail = (problem: ResultProblem, seat: string, fields: RejectedField[]) => {
  if (problem === 'missing') return 'it finished without a final answer';
  if (problem === 'invalid_json') return 'its final answer was not valid JSON';
  if (problem === 'wrong_role') return `its answer was not a ${seat} result`;
  return fields.length
    ? `its ${seat} result had invalid or missing fields: ${fields.map((field) => `${field.name} (${field.reason})`).join(', ')}`
    : `its ${seat} result did not match the expected shape`;
};

/** A Writer may report an empty note as null; treat it like the omitted note the schema accepts. */
const withoutNullNote = (data: object): object => {
  const packet = (data as { packet?: unknown }).packet;
  if (!packet || typeof packet !== 'object' || (packet as { note?: unknown }).note !== null)
    return data;
  return { ...data, packet: { ...packet, note: '' } };
};

/** A rejected result: fixed wording, a category and known field names only. */
const runtimeResultError = (
  resultProblem: ResultProblem,
  rejected: RejectedField[],
  seat: string,
) =>
  Object.assign(
    new Error(
      `The runtime did not return a valid structured result: ${detail(resultProblem, seat, rejected)}. Nothing was saved from this run. Retry the step.`,
    ),
    {
      code: 'PITCHCREW_RUNTIME_RESULT_INVALID',
      resultProblem,
      fields: rejected.map((field) => field.name),
    },
  );

/**
 * Parse a workflow result. Failures keep only a fixed category and known schema field names;
 * the runtime's text, values and validator messages stay out of the error.
 */
export const parseWorkflowResult = (text: string, context: RunContext): RunResult => {
  const seat = workflowSeat(context.role);
  const cleaned = cleanResult(text);
  if (!cleaned) throw runtimeResultError('missing', [], seat);
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    throw runtimeResultError('invalid_json', [], seat);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data))
    throw runtimeResultError('schema', [], seat);
  data = withoutNullNote(data);
  const parsed = runResultSchema.safeParse(data);
  if (!parsed.success) {
    const role = (data as { role?: unknown }).role;
    if (typeof role === 'string' && role !== seat && ['scout', 'writer', 'reviewer'].includes(role))
      throw runtimeResultError('wrong_role', [], seat);
    throw runtimeResultError('schema', rejectedFields(parsed.error, data), seat);
  }
  if (parsed.data.role !== seat) throw runtimeResultError('wrong_role', [], seat);
  return parsed.data;
};
/**
 * Parse a chat reply. A malformed or cut-off reply gets the same fixed, retryable error as a
 * workflow result, never the JSON parser's message or the runtime's text.
 */
export const parseChatResult = (text: string) => {
  const cleaned = cleanResult(text);
  let data: unknown;
  try {
    data = JSON.parse(cleaned);
  } catch {
    throw Object.assign(
      new Error(
        'The reply came back incomplete or malformed, so it wasn’t saved. Retry the message.',
      ),
      { code: 'PITCHCREW_RUNTIME_RESULT_INVALID', resultProblem: 'invalid_json', fields: [] },
    );
  }
  return chatResultSchema.parse(data);
};
const parses = (text: string) => {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
};
// Any info string (json, JSON, jsonc, …); blocks that do not parse are skipped.
const fencedBlocks = /```[\w-]*[^\S\n]*\n([\s\S]*?)```/g;
/**
 * The JSON in a final answer: the whole answer, else its last parseable fenced block, else its
 * last JSON object. Runtimes often write prose before the JSON despite the prompt.
 */
export const cleanResult = (text: string) => {
  const trimmed = text.trim();
  if (parses(trimmed)) return trimmed;
  const fenced = [...trimmed.matchAll(fencedBlocks)]
    .map((match) => match[1]!.trim())
    .filter(parses)
    .at(-1);
  if (fenced) return fenced;
  // shortcut: the object must end at the answer's last `}`; prose after it with braces defeats this.
  const end = trimmed.lastIndexOf('}');
  for (let start = trimmed.indexOf('{'); start >= 0 && start < end;) {
    const candidate = trimmed.slice(start, end + 1);
    if (parses(candidate)) return candidate;
    start = trimmed.indexOf('{', start + 1);
  }
  return trimmed.replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
};

/** Appended to the prompt for the one automatic retry after an unreadable final answer. */
export const resultCorrection =
  'Your previous attempt at this task already ran, but its final answer could not be used. Actions it took (messages, queued runs, board changes) already happened: check the board and do not repeat them. Your final answer must be valid JSON matching the JSON form given above: one JSON object only, with no prose and no code fences.';
/** A retry with less time than this would only end in a timeout that hides the real problem. */
const minimumRetryTime = 60_000;

/**
 * Launch a workflow run and parse its result. An unusable final answer gets exactly one
 * automatic retry with a corrective nudge before the error reaches the queue.
 */
export const runWorkflowWithRetry = async (
  context: RunContext,
  prompt: string,
  launch: (prompt: string) => Promise<string>,
): Promise<RunResult> => {
  try {
    return parseWorkflowResult(await launch(prompt), context);
  } catch (error) {
    if (
      context.signal.aborted ||
      (error as { code?: unknown }).code !== 'PITCHCREW_RUNTIME_RESULT_INVALID' ||
      (context.deadline && context.deadline.expiresAt - Date.now() < minimumRetryTime)
    )
      throw error;
    context.onPhase?.('Asking for a valid final answer…');
    return parseWorkflowResult(await launch(`${prompt}\n${resultCorrection}`), context);
  }
};
export const parseResult = (text: string, context: RunContext): RunResult => {
  const cleaned = cleanResult(text);
  const result = runResultSchema.parse(JSON.parse(cleaned));
  if (result.role !== workflowSeat(context.role))
    throw new Error('The runtime returned a result for the wrong role.');
  return result;
};
