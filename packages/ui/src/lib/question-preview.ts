import type { UserInputRequest } from '@pitchcrew/core';
import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { unified } from 'unified';
import { wordCut } from './text.ts';

type QuestionText = Pick<
  UserInputRequest,
  | 'question'
  | 'applicationRequirementId'
  | 'applicationContextRevision'
  | 'personalApplicationAnswer'
>;

type MarkdownNode = {
  type: string;
  value?: string;
  alt?: string | null;
  children?: readonly MarkdownNode[];
};

const markdown = unified().use(remarkParse).use(remarkGfm).freeze();
const previews = new WeakMap<Partial<QuestionText>, string>();

/** A bound prompt quotes an application requirement or a form field verbatim. */
export const isBoundQuestion = (question: Partial<QuestionText>) =>
  !question.personalApplicationAnswer &&
  Boolean(question.applicationRequirementId || question.applicationContextRevision);

const inlineText = (node: MarkdownNode): string => {
  if (node.type === 'html') return '';
  if (node.type === 'break') return ' ';
  return node.value ?? node.alt ?? node.children?.map(inlineText).join('') ?? '';
};

const firstText = (nodes: readonly MarkdownNode[] = []): string => {
  for (const node of nodes) {
    const text =
      node.type === 'list' || node.type === 'listItem' || node.type === 'blockquote'
        ? firstText(node.children)
        : node.type === 'table'
          ? (node.children?.[0]?.children?.map(inlineText).join(' · ') ?? '')
          : inlineText(node);
    if (text.trim()) return text;
  }
  return '';
};

/** Use the first readable block for compact labels without exposing markup or link targets. */
export const questionPreview = (question?: Partial<QuestionText>) => {
  if (!question?.question) return 'A question for you';
  const cached = previews.get(question);
  if (cached) return cached;
  const text = isBoundQuestion(question)
    ? question.question
    : firstText(markdown.parse(question.question).children);
  const preview = wordCut(text, 180) || 'A question for you';
  previews.set(question, preview);
  return preview;
};
