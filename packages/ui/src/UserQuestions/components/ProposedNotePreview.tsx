import { memo, useState } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { QuestionMarkdown } from './QuestionPrompt.tsx';

/**
 * Preview of the exact Markdown note a profile edit approval would save: rendered by default for
 * readable review, with a Source toggle to inspect the verbatim Markdown before approving.
 */
export const ProposedNotePreview = memo(({ content }: { content: string }) => {
  const [mode, setMode] = useState<'rendered' | 'source'>('rendered');
  if (content.length === 0) {
    return (
      <section className="user-question-note" aria-label="Proposed note" data-mode="empty">
        <p className="user-question-note-empty">Empty note</p>
      </section>
    );
  }
  const hasVisibleContent = content.trim().length > 0;
  return (
    <section className="user-question-note" aria-label="Proposed note" data-mode={mode}>
      <div className="user-question-note-bar">
        <span className="user-question-note-label">Proposed note</span>
        <fieldset aria-label="Note preview" className="ui-segment user-question-note-toggle">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={mode === 'rendered'}
            onClick={() => setMode('rendered')}
          >
            Rendered
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-pressed={mode === 'source'}
            onClick={() => setMode('source')}
          >
            Source
          </Button>
        </fieldset>
      </div>
      <div className="user-question-note-body">
        {mode === 'source' ? (
          <pre className="user-question-note-source">{content}</pre>
        ) : hasVisibleContent ? (
          <QuestionMarkdown className="user-question-note-markdown">{content}</QuestionMarkdown>
        ) : (
          <p className="user-question-note-empty">Empty note</p>
        )}
      </div>
    </section>
  );
});
