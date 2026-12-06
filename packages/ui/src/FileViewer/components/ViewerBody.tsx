import { Suspense } from 'react';
import type { FileViewerModel } from '../hooks/useFileViewer.ts';
import { ViewerDocument } from './ViewerDocument.tsx';

/** The scrolling document: PDF and Word pages on the tray, or one reading pane for text. */
export const ViewerBody = ({ model }: { model: FileViewerModel }) => {
  const { file, attachBody } = model;
  return (
    // The document is the dialog's first stop, so arrow keys, Page Down and Space scroll it.
    <section
      className="file-view-body"
      ref={attachBody}
      aria-label={`${file.name} contents`}
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard readers scroll the document.
      tabIndex={0}
    >
      <Suspense fallback={<output className="file-view-loading">Loading document viewer…</output>}>
        <ViewerDocument model={model} />
      </Suspense>
    </section>
  );
};
