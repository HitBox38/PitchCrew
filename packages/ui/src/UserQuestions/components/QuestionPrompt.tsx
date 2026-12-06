import { memo } from 'react';
import type { UserInputRequest } from '@pitchcrew/core';
import { defaultRehypePlugins } from 'streamdown';
import { MarkdownContent } from '@/components/MarkdownContent/index.tsx';
import { noRemoteImages } from '@/components/ai-elements/message/constants.tsx';
import { isBoundQuestion } from '@/lib/question-preview.ts';

const rehypePlugins = Object.entries(defaultRehypePlugins).flatMap(([name, plugin]) =>
  name === 'raw' ? [] : [plugin],
);

export const QuestionMarkdown = memo(
  ({ children, className }: { children: string; className?: string }) => (
    <MarkdownContent
      className={className ?? 'user-question-markdown'}
      components={noRemoteImages}
      controls={false}
      rehypePlugins={rehypePlugins}
      skipHtml
    >
      {children}
    </MarkdownContent>
  ),
);

export const QuestionPrompt = ({
  question,
  labelled = false,
}: {
  question: UserInputRequest;
  labelled?: boolean;
}) => (
  <>
    <div
      id={labelled ? `question-title-${question.id}` : undefined}
      className="user-question-title"
    >
      {isBoundQuestion(question) ? (
        <span className="whitespace-pre-wrap">{question.question}</span>
      ) : (
        <QuestionMarkdown>{question.question}</QuestionMarkdown>
      )}
    </div>
    {question.reason ? (
      <div
        id={labelled ? `question-reason-${question.id}` : undefined}
        className="user-question-reason"
      >
        <QuestionMarkdown>{question.reason}</QuestionMarkdown>
      </div>
    ) : null}
  </>
);
