import type { ExtractedJob } from './application-context.ts';
import type { FormControl } from './submissions.ts';

export type FormAnswer = { question: string; answer: string };
/** Inspection clips at this length, so a label reaching the limit may be incomplete. */
export const formControlTextLimit = 500;
type Choice = Pick<
  FormControl,
  'label' | 'type' | 'options' | 'choiceGroup' | 'visible' | 'disabled'
>;

// Unwrap distinct spans independently. Keep literal in-word marks and unbalanced runs.
const unEmphasize = (text: string) =>
  text
    .trim()
    .replace(/(?<![\p{L}\p{N}*\\])(\*{1,3})(?!\s)([^*]+?)(?<![\s\\])\1(?![\p{L}\p{N}*])/gu, '$2')
    .replace(
      /(?<![\p{L}\p{N}_\\])(_{1,3})(?!\s)((?:[^_]|(?<=[\p{L}\p{N}])_(?=[\p{L}\p{N}]))+?)(?<![\s\\])\1(?![\p{L}\p{N}_])/gu,
      '$2',
    );

/** Keep the question attached. A reviewed "Yes" is not evidence for every Yes on the page. */
export const parseFormAnswers = (markdown: string): FormAnswer[] => {
  const lines = markdown
    .replace(/^\uFEFF?---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/, '')
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .split(/\r?\n/);
  const answers: FormAnswer[] = [];
  for (const raw of lines) {
    const line = raw.trim().replace(/^(?:#{1,6}|[-*+]|\d+[.)])\s+/, '');
    const emphasized = /^(\*{1,3}|_{1,3})(.+?)\1(?:\s*[:?]|\s+[-–—]\s+|\s+)\s*(.+)$/.exec(line);
    const plain = emphasized ? null : /^(.+?[?:])\s+(.+)$/.exec(line);
    const question = (emphasized?.[2] ?? plain?.[1] ?? '').trim().replace(/:$/, '').trim();
    const answer = unEmphasize(emphasized?.[3] ?? plain?.[2] ?? '');
    if (question && answer) answers.push({ question, answer });
  }
  return answers;
};

// Typography only. Keep every word, number, sign and parenthetical qualification.
const labelKey = (value: string) =>
  value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[‐‑–—]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.$/, '');
const questionKey = (value: string) =>
  labelKey(value)
    .replace(/\s*\*$/, '')
    .replace(/[?:]$/, '')
    .trim();

/** Use the same unambiguous answers for the brief and browser field checks. */
export const resolvedFormAnswers = (answers: readonly FormAnswer[]) => {
  const resolved = new Map<string, string>();
  const uncertain = new Set<string>();
  for (const entry of answers) {
    const key = questionKey(entry.question);
    if (!key || key.includes('[hidden]') || uncertain.has(key) || !entry.answer.trim()) continue;
    const answer = unEmphasize(entry.answer);
    const previous = resolved.get(key);
    if (
      !answer ||
      /^(?:tbd|unknown|confirm with (?:the )?(?:user|candidate)|\[add\])\.?$/i.test(answer) ||
      (previous && labelKey(previous) !== labelKey(answer))
    ) {
      uncertain.add(key);
      resolved.delete(key);
    } else if (!previous) resolved.set(key, answer);
  }
  return resolved;
};

/** A single complete question and exactly one option must agree, including after normalization. */
export const reviewedRadio = (
  fields: readonly Choice[],
  question: string,
  answers: readonly FormAnswer[],
  value?: string,
) => matchingRadio(fields, question, resolvedFormAnswers(answers), value);

const matchingRadio = (
  fields: readonly Choice[],
  question: string,
  resolved: ReadonlyMap<string, string>,
  value?: string,
) => {
  const key = questionKey(question);
  const answer = resolved.get(key);
  if (!answer || !labelKey(answer) || question.length >= formControlTextLimit) return;
  const group = fields.filter((field) => questionKey(field.label) === key);
  const id = group[0]?.choiceGroup;
  if (
    id === undefined ||
    group.length < 2 ||
    group.some(
      (field) =>
        field.type !== 'radio' ||
        field.choiceGroup !== id ||
        field.options.length !== 1 ||
        !field.options[0]?.trim() ||
        field.options[0].length >= formControlTextLimit ||
        field.options[0].includes('[hidden]'),
    ) ||
    fields.some((field) => field.choiceGroup === id && questionKey(field.label) !== key)
  )
    return;
  const matches = group.filter((field) => labelKey(field.options[0]!) === labelKey(answer));
  const selected = matches[0];
  if (matches.length !== 1 || !selected?.visible || selected.disabled) return;
  // An opaque ID is never positive evidence. A value naming a different option conflicts.
  if (
    value &&
    group.some((field) => field !== selected && labelKey(field.options[0]!) === labelKey(value))
  )
    return;
  return selected;
};

/** Display only. Neither inspection annotations nor the revision-bound brief are rewritten. */
export const formAnswerView = <T extends ExtractedJob>(
  brief: T,
  packetAnswers: FormAnswer[],
): T => {
  const form = brief.form;
  if (form?.status !== 'inspected') return brief;
  const requirements = [...brief.requirements];
  const resolved = resolvedFormAnswers([...brief.requirements, ...packetAnswers]);
  const fields = form.fields.map((field) => ({ ...field }));
  const questions = new Map<string, typeof fields>();
  for (const field of fields) {
    const key = questionKey(field.label);
    if (!key) continue;
    if (!questions.has(key)) questions.set(key, []);
    questions.get(key)!.push(field);
  }
  for (const [key, group] of questions) {
    const first = group[0]!;
    if (
      group.some(
        (field) =>
          !field.visible ||
          field.disabled ||
          !field.assessed ||
          ['hidden', 'file', 'password', 'submit', 'button', 'reset'].includes(field.type),
      )
    )
      continue;
    if (
      group.length > 1 &&
      (first.choiceGroup === undefined ||
        group.some((field) => field.choiceGroup !== first.choiceGroup || field.type !== 'radio'))
    )
      continue;
    const question = first.label;
    const entries = brief.requirements.filter((entry) => questionKey(entry.question) === key);
    const entry = entries[0];
    if (entries.length > 1 || (entry && !entry.personal)) continue;
    const answer =
      first.type === 'radio'
        ? matchingRadio(fields, question, resolved)?.options[0]
        : resolved.get(key);
    const missing = group.find((field) => field.missingAnswer)?.missingAnswer;
    const required = group.some((field) => field.required || field.requiredMarker);
    if (!entry && !missing && !answer && !(required && first.type === 'radio')) continue;
    if (!entry) {
      let id = 'form-' + fields.indexOf(first);
      while (requirements.some((requirement) => requirement.id === id)) id += '-';
      requirements.push({
        id,
        question,
        personal: true,
        required,
        answer: answer ?? '',
      });
    } else if (answer && !entry.answer.trim()) {
      requirements[requirements.indexOf(entry)] = { ...entry, answer };
    }
    for (const field of group) field.missingAnswer = '';
    if (!answer)
      first.missingAnswer =
        first.type === 'radio' && entry?.answer.trim()
          ? 'We couldn’t match your saved answer to a single option. Confirm which option to select.'
          : missing || 'Confirm your answer.';
  }
  return { ...brief, requirements, form: { ...form, fields } };
};
