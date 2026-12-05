import { useEffect, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { Button } from '@pitchcrew/design-system/button';
import { keyedItems } from '@/lib/list-keys.ts';
import { PdfThumbnail } from './PdfThumbnail.tsx';
/** Thumbnails beside the pages: sticky and as tall as the reading area, scrolling on its own. */
export const PdfSidebar = ({
  document,
  height,
  current,
  jump,
}: {
  document: PDFDocumentProxy;
  height: number;
  current: number;
  jump: (page: number) => void;
}) => {
  const [outline, setOutline] = useState<{ title: string; dest: unknown }[]>([]);
  useEffect(() => {
    let cancelled = false;
    void document
      .getOutline()
      .then((items) => {
        if (!cancelled) setOutline((items ?? []).flatMap((item) => [item, ...(item.items ?? [])]));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [document]);
  const follow = async (dest: unknown) => {
    const destination = typeof dest === 'string' ? await document.getDestination(dest) : dest;
    if (!Array.isArray(destination)) return;
    const first = destination[0];
    const index = typeof first === 'number' ? first : await document.getPageIndex(first);
    jump(index + 1);
  };
  const pageNumbers = Array.from({ length: document.numPages }, (_, offset) => offset + 1);
  return (
    <nav
      className="file-page-sidebar"
      aria-label="Page thumbnails"
      style={{ height }}
      data-find-ignore
    >
      {outline.length ? (
        <div className="pdf-outline">
          <h3>Document outline</h3>
          {keyedItems(outline, (item) => `${item.title}:${JSON.stringify(item.dest ?? null)}`).map(
            ({ item, key }) => (
              <Button
                key={key}
                size="sm"
                variant="ghost"
                onClick={() => void follow(item.dest).catch(() => {})}
              >
                {item.title}
              </Button>
            ),
          )}
        </div>
      ) : null}
      {pageNumbers.map((pageNumber) => (
        <PdfThumbnail
          key={pageNumber}
          document={document}
          pageNumber={pageNumber}
          current={pageNumber === current}
          select={() => jump(pageNumber)}
        />
      ))}
    </nav>
  );
};
