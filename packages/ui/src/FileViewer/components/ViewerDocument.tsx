import { lazy } from 'react';
import type { FileViewerModel } from '../hooks/useFileViewer.ts';
import { ImageDocument } from './ImageDocument.tsx';
import { TextDocument } from './TextDocument.tsx';

const PdfDocument = lazy(() => import('./PdfDocument.tsx'));
const DocxDocument = lazy(() => import('./DocxDocument.tsx'));

export const ViewerDocument = ({ model }: { model: FileViewerModel }) => {
  const { file, settings, setRoot, zoom, reportError } = model;
  const zoomDocx = (direction: -1 | 0 | 1, point?: { x: number; y: number }) =>
    direction ? model.zoomAt(direction, point) : zoom.resetZoom();
  if (file.kind === 'pdf') {
    return (
      <div ref={setRoot} className="file-pdf-root">
        <PdfDocument
          bytes={file.bytes!}
          settings={settings}
          onInfo={model.onInfo}
          onPage={model.onPage}
          onScale={zoom.onScale}
          current={model.visiblePage}
          onError={reportError}
        />
      </div>
    );
  }
  if (file.kind === 'docx' && settings.mode === 'rendered') {
    return (
      <DocxDocument
        bytes={file.bytes!}
        name={file.name}
        settings={settings}
        onRoot={setRoot}
        onFind={model.openFind}
        onEscape={model.closeFromFrame}
        onScale={zoom.onScale}
        onZoom={zoomDocx}
        onError={reportError}
      />
    );
  }
  if (file.kind === 'image') {
    return (
      <ImageDocument
        file={file}
        settings={settings}
        onScale={zoom.onScale}
        onReady={model.onImageReady}
        onError={reportError}
      />
    );
  }
  return <TextDocument file={file} settings={settings} setRoot={setRoot} />;
};
