import { memo, useMemo, useState } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { CodeBlockCopyButton } from '@pitchcrew/design-system/code-block';
import { cn } from '@pitchcrew/design-system/utils';
import { noRemoteImages } from '@/components/ai-elements/message/constants.tsx';
import { MarkdownContent } from '../index.tsx';
import {
  hiddenMarkdownNotice,
  markdownNoteModes,
  safeMarkdownRehypePlugins,
  type MarkdownNotePreviewProps,
} from '../helpers.ts';

/**
 * Safe Markdown preview for profile notes awaiting review: rendered by default for readability,
 * with a Source toggle (and optional exact-source copy) to inspect verbatim Markdown.
 */
export const MarkdownNotePreview = memo(
  ({
    label,
    content,
    emptyLabel = 'Empty note',
    defaultMode = 'rendered',
    copyable = false,
    scrollable = false,
    className,
  }: MarkdownNotePreviewProps) => {
    const [mode, setMode] = useState<'rendered' | 'source'>(defaultMode);
    const isEmpty = content === null || content.length === 0;
    const hiddenNotice = useMemo(
      () => (isEmpty ? null : hiddenMarkdownNotice(content)),
      [content, isEmpty],
    );
    if (isEmpty) {
      return (
        <section className={cn('markdown-note', className)} aria-label={label} data-mode="empty">
          {scrollable ? (
            <div className="markdown-note-bar">
              <span className="markdown-note-label">{label}</span>
            </div>
          ) : null}
          <p className="markdown-note-empty">{emptyLabel}</p>
        </section>
      );
    }
    return (
      <section className={cn('markdown-note', className)} aria-label={label} data-mode={mode}>
        <div className="markdown-note-bar">
          <span className="markdown-note-label">{label}</span>
          <div className="markdown-note-controls">
            <fieldset aria-label={`${label} view`} className="ui-segment markdown-note-toggle">
              {markdownNoteModes.map(([value, text]) => (
                <Button
                  key={value}
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-pressed={mode === value}
                  onClick={() => setMode(value)}
                >
                  {text}
                </Button>
              ))}
            </fieldset>
            {copyable ? (
              <CodeBlockCopyButton key={content} value={content} aria-label={`Copy ${label}`} />
            ) : null}
          </div>
        </div>
        {mode === 'rendered' && hiddenNotice ? (
          <p className="markdown-note-notice" role="note">
            {hiddenNotice}
          </p>
        ) : null}
        <div className="markdown-note-body" data-scrollable={scrollable || undefined}>
          {mode === 'source' ? (
            <pre className="markdown-note-source">{content}</pre>
          ) : content.trim().length > 0 ? (
            <MarkdownContent
              className="markdown-note-rendered"
              components={noRemoteImages}
              controls={false}
              rehypePlugins={safeMarkdownRehypePlugins}
              skipHtml
            >
              {content}
            </MarkdownContent>
          ) : (
            <p className="markdown-note-empty">{emptyLabel}</p>
          )}
        </div>
      </section>
    );
  },
);
