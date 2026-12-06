import { noRemoteImages } from '@/components/ai-elements/message/constants.tsx';
import { MarkdownContent } from '@/components/MarkdownContent/index.tsx';
import type { FileViewerModel } from '../hooks/useFileViewer.ts';

export const TextDocument = ({
  file,
  settings,
  setRoot,
}: Pick<FileViewerModel, 'file' | 'settings' | 'setRoot'>) => {
  const rendered = file.kind === 'markdown' && settings.mode === 'rendered';
  const text = file.text ?? '';
  const whiteSpace = settings.wrap ? 'pre-wrap' : 'pre';
  return (
    <article
      ref={setRoot}
      className="file-text-document"
      data-mode={rendered ? 'rendered' : 'source'}
      // 100% is a 16px reading size, whatever the app's interface text size.
      style={{ fontSize: `${settings.zoom / 100}rem` }}
    >
      {rendered ? (
        // Streamdown's table controls would download content the packet gate still locks.
        <MarkdownContent components={noRemoteImages} controls={false}>
          {text}
        </MarkdownContent>
      ) : (
        <pre style={{ whiteSpace }}>{text}</pre>
      )}
    </article>
  );
};
