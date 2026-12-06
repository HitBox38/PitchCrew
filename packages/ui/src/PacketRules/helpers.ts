import { numericProblem } from './numeric.ts';
import { packetDocumentLabels } from '@pitchcrew/core/packet-documents';
import { kindLabels } from './constants.ts';
import type { DraftResult, RuleIssue, RuleView } from './types.ts';

const documentLabels: Readonly<Record<string, string>> = packetDocumentLabels;

export const formatRules = (rules: unknown): string => {
  return `${JSON.stringify(rules, null, 2)}\n`;
};

export const parseDraft = (text: string): DraftResult => {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch (error) {
    return {
      error: `This is not valid JSON. ${error instanceof Error ? error.message : ''}`.trim(),
    };
  }
};

export const ruleDetail = (rule: Record<string, unknown>): string => {
  if (rule.kind === 'word_limit' && numericProblem(rule, 'max'))
    return rule.max === null || rule.max === undefined
      ? 'Set a word limit to finish this rule.'
      : 'Correct the word limit to finish this rule.';
  if (rule.kind === 'max_bullets' && numericProblem(rule, 'max'))
    return rule.max === null || rule.max === undefined
      ? 'Set a bullet limit to finish this rule.'
      : 'Correct the bullet limit to finish this rule.';
  if (rule.kind === 'word_limit')
    return `At most ${String(rule.max)} ${rule.count === 'all' ? 'words' : 'body words'}.`;
  if (rule.kind === 'max_bullets')
    return `At most ${String(rule.max)} bullets per section${rule.heading ? `, for sections headed by lines matching ${regex(rule, 'heading')}` : ''}.`;
  if (rule.kind === 'canonical_lines') {
    const values = Array.isArray(rule.values) ? rule.values.length : 0;
    return `Lines matching ${regex(rule, 'selector')} must equal one of ${values} listed ${values === 1 ? 'entry' : 'entries'}.`;
  }
  if (
    rule.kind === 'pattern' &&
    rule.equals === undefined &&
    rule.maxCount !== undefined &&
    numericProblem(rule, 'maxCount')
  )
    return rule.maxCount === null || rule.maxCount === undefined
      ? 'Set a match limit to finish this rule.'
      : 'Correct the match limit to finish this rule.';
  if (rule.kind === 'pattern')
    return rule.equals !== undefined
      ? `Every match of ${regex(rule, 'pattern')} must capture “${text(rule.equals)}”.`
      : `At most ${typeof rule.maxCount === 'number' ? rule.maxCount : 0} matches of ${regex(rule, 'pattern')}.`;
  return 'Unknown rule kind.';
};

/** The list title for a rule: its documents and condition, e.g. “Resume — at most 650 words”. */
export const ruleSentence = (rule: Record<string, unknown>): string => {
  const documents = Array.isArray(rule.documents)
    ? rule.documents.map((value) => documentLabels[String(value)] ?? String(value)).join(', ')
    : '';
  return `${documents || kindLabels[text(rule.kind)] || 'Rule'} — ${ruleCondition(rule)}`;
};

const ruleCondition = (rule: Record<string, unknown>): string => {
  if (rule.kind === 'word_limit' && numericProblem(rule, 'max'))
    return rule.max === null || rule.max === undefined
      ? 'word limit needs a value'
      : 'word limit needs correction';
  if (rule.kind === 'max_bullets' && numericProblem(rule, 'max'))
    return rule.max === null || rule.max === undefined
      ? 'bullet limit needs a value'
      : 'bullet limit needs correction';
  if (rule.kind === 'word_limit')
    return `at most ${String(rule.max)} ${rule.count === 'all' ? 'words' : 'body words'}`;
  if (rule.kind === 'max_bullets') return `at most ${String(rule.max)} bullets per section`;
  if (rule.kind === 'canonical_lines') {
    const values = Array.isArray(rule.values) ? rule.values.length : 0;
    return `lines matching ${regex(rule, 'selector')} use ${values} listed ${values === 1 ? 'value' : 'values'}`;
  }
  if (rule.kind === 'pattern') {
    if (
      rule.equals === undefined &&
      rule.maxCount !== undefined &&
      numericProblem(rule, 'maxCount')
    )
      return rule.maxCount === null || rule.maxCount === undefined
        ? 'match limit needs a value'
        : 'match limit needs correction';
    if (rule.equals !== undefined)
      return `${regex(rule, 'pattern')} must capture “${text(rule.equals)}”`;
    const count = typeof rule.maxCount === 'number' ? rule.maxCount : 0;
    return count ? `at most ${count} of ${regex(rule, 'pattern')}` : `no ${regex(rule, 'pattern')}`;
  }
  return 'unknown rule kind';
};

/** Readable rows for whatever the draft holds, even when parts of it are invalid. */
export const ruleViews = (value: unknown): RuleView[] => {
  const rules = (value as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rules)) return [];
  return rules.map((item, index) => {
    const rule = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const documents = Array.isArray(rule.documents)
      ? rule.documents.map((document) => documentLabels[String(document)] ?? String(document))
      : [];
    return {
      index,
      id: text(rule.id) || `Rule ${index + 1}`,
      kind: kindLabels[text(rule.kind)] ?? 'Unknown kind',
      severity: text(rule.severity) || 'unset',
      documents: documents.join(', ') || 'No documents',
      detail: text(rule.message) || ruleDetail(rule),
    };
  });
};

/** Paths inside a rule drop their `rules.N` prefix because the rule is already shown. */
export const issueText = (issue: RuleIssue): string => {
  const inRule = issue.path[0] === 'rules' && typeof issue.path[1] === 'number';
  const path = (inRule ? issue.path.slice(2) : issue.path).join('.');
  const message = issue.message
    .replace(/Invalid input: expected number, received \w+/g, 'Enter a number.')
    .replace(/Invalid input: expected string, received \w+/g, 'Enter text.');
  return path ? `${path}: ${message}` : message;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const regex = (rule: Record<string, unknown>, field: string) =>
  `/${text(rule[field])}/${text(rule.flags)}`;

export const issuesForRule = (issues: RuleIssue[], index: number) =>
  issues.filter((issue) => issue.path[0] === 'rules' && issue.path[1] === index);
export const fileIssues = (issues: RuleIssue[]) =>
  issues.filter((issue) => !(issue.path[0] === 'rules' && typeof issue.path[1] === 'number'));

export const rulesActionsStatus = ({
  checking,
  problems,
  dirty,
  hasError,
  ruleCount,
}: {
  checking: boolean;
  problems: number;
  dirty: boolean;
  hasError: boolean;
  ruleCount: number;
}): { note: string; hasProblem: boolean } => {
  const hasProblem = problems > 0 || hasError;
  if (checking) return { note: 'Checking…', hasProblem };
  if (problems) {
    return {
      note: `${problems} ${problems === 1 ? 'problem' : 'problems'} to fix before saving`,
      hasProblem,
    };
  }
  if (dirty) return { note: 'Unsaved changes', hasProblem };
  if (hasError) return { note: 'Repair required', hasProblem };
  return { note: `${ruleCount} saved rules`, hasProblem };
};
