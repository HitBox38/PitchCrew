import { useEffect, useRef, useState } from 'react';
import { localPdfTask } from '@/FileViewer/pdf-task.ts';

/** A first-page thumbnail of the server-rendered PDF. The full viewer uses these same bytes. */
export const PdfStylePage = ({ bytes }: { bytes: string }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const target = canvas.current;
    if (!target) return;
    let cancelled = false;
    let loading: Awaited<ReturnType<typeof localPdfTask>> | undefined;
    let render: { cancel: () => void; promise: Promise<unknown> } | undefined;
    void localPdfTask(bytes)
      .then(async (task) => {
        loading = task;
        if (cancelled) {
          await task.destroy();
          return;
        }
        const page = await (await task.promise).getPage(1);
        if (cancelled) return;
        const width = page.getViewport({ scale: 1 }).width;
        const viewport = page.getViewport({ scale: 720 / width });
        target.width = Math.ceil(viewport.width);
        target.height = Math.ceil(viewport.height);
        render = page.render({ canvas: target, viewport });
        await render.promise;
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
      render?.cancel();
      void loading?.destroy().catch(() => {});
    };
  }, [bytes]);
  return error ? (
    <p className="p-4 text-sm">Preview unavailable. Open the PDF to inspect it.</p>
  ) : (
    <canvas ref={canvas} className="block h-auto w-full" aria-hidden="true" />
  );
};
