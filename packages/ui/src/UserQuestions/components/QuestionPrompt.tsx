import { memo } from 'react';
import type { UserInputRequest } from '@pitchcrew/core';
import { defaultRehypePlugins } from 'streamdown';
import { MarkdownContent } from '@/components/MarkdownContent/index.tsx';
import { noRemoteImages } from '@/components/ai-elements/message/constants.tsx';

const rehypePlugins = Object.entries(defaultRehypePlugins).flatMap(([name, plugin]) =>
  name === 'raw' ? [] : [plugin],
);

const QuestionMarkdown = memo(({ children }: { children: string }) => (
  <MarkdownContent
    className="user-question-markdown"
    components={noRemoteImages}
    controls={false}
    rehypePlugins={rehypePlugins}
    skipHtml
  >
    {children}
  </MarkdownContent>
));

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
      {/* Bound application prompts quote the exact requirement or form label. */}
      {question.applicationContextRevision && !question.personalApplicationAnswer ? (
        question.question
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
