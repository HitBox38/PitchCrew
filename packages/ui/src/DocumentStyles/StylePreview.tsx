import { documentStyleLabels, type DocumentStylePreview } from '@pitchcrew/core/document-styles';
import { Button } from '@pitchcrew/design-system/button';
import type { ViewerFile } from '@/FileViewer/types.ts';
import { PdfStylePage } from './PdfStylePage.tsx';
import { previewFindings, styleFile, type PreviewDocument } from './preview-files.ts';

export const StylePreview = ({
  preview,
  source,
  selected,
  select,
  open,
}: {
  preview: DocumentStylePreview;
  source: PreviewDocument;
  selected: boolean;
  select: () => void;
  open: (file: ViewerFile) => void;
}) => {
  const file = styleFile(preview, source);
  const findings = previewFindings(preview, source);
  const name = documentStyleLabels[preview.pdf.style];
  return (
    <section className="min-w-0 space-y-2" aria-label={name}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button
          size="sm"
          variant={selected ? 'secondary' : 'ghost'}
          onClick={select}
          aria-pressed={selected}
        >
          {name}
        </Button>
        {file ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => open(file)}
            aria-label={`Open ${name} PDF`}
          >
            Open PDF
          </Button>
        ) : null}
      </div>
      {preview.pdf.style === 'roomy' ? (
        <p className="quiet">Serif headings and roomier spacing</p>
      ) : null}
      {file?.bytes ? (
        <div className="overflow-hidden rounded-md border border-border bg-white">
          <PdfStylePage key={file.id} bytes={file.bytes} />
        </div>
      ) : (
        <p className="quiet rounded-md border border-border p-4">PDF unavailable</p>
      )}
      {file?.pages ? (
        <p className="quiet">
          {file.pages} {file.pages === 1 ? 'page' : 'pages'}
        </p>
      ) : null}
      {findings.length ? (
        <ul className="list-disc space-y-1 pl-4 text-sm">
          {findings.map((finding) => (
            <li
              key={`${finding.message}:${finding.page ?? ''}`}
              className={finding.severity === 'error' ? 'text-destructive' : 'quiet'}
            >
              {finding.page ? `Page ${finding.page} · ` : ''}
              {finding.message}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
};
