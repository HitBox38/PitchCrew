import type { ArtifactLayout, Packet, PacketArtifact, PdfLayout } from '@pitchcrew/core';
import { createHash } from 'node:crypto';
import { type FontSearch, systemFonts } from './documents/font-search.ts';
import { readZip } from './documents/zip.ts';
import type { RenderedLine } from './documents/pdf.ts';

// Formatted layouts read Markdown structure; plain layouts print the Markdown literally. Neither
// executes HTML, fetches URLs or silently drops text, and identical input gives identical bytes.
export const renderArtifacts = async (
  packet: Packet,
  formats: ('pdf' | 'docx')[],
  layout: ArtifactLayout = 'formatted',
  { fonts = systemFonts(), sources = ['resume', 'coverLetter'], pdf }: RenderOptions = {},
): Promise<PacketArtifact[]> => {
  const output: PacketArtifact[] = [];
  for (const source of sources) {
    const text = packet[source];
    const render = (settings?: PdfLayout) =>
      import('./documents/pdf.ts').then(({ formattedPdf }) =>
        formattedPdf(text, source, fonts, settings),
      );
    let standard: ReturnType<typeof render> | undefined;
    const formatted = () => (standard ??= render(pdf ? { paper: pdf.paper } : undefined));
    for (const format of formats) {
      let bytes: Buffer;
      if (layout === 'plain') {
        const { plainPdf, plainDocx } = await import('./documents/plain.ts');
        bytes =
          format === 'pdf'
            ? (await plainPdf(text, pdf?.paper)).bytes
            : await plainDocx(text, pdf?.paper);
      } else if (format === 'pdf') bytes = (await (pdf ? render(pdf) : formatted())).bytes;
      else {
        // The DOCX page estimate comes from the matching PDF layout. Text the PDF font cannot
        // show still exports as DOCX, without an estimate.
        const pages = await formatted().then(
          (rendered) => rendered.pages,
          () => undefined,
        );
        const { formattedDocx } = await import('./documents/docx.ts');
        bytes = await formattedDocx(text, source, pages, pdf?.paper);
      }
      output.push({
        name: `${source === 'resume' ? 'resume' : 'cover_letter'}.${format}`,
        mimeType: mimeTypes[format],
        source,
        bytes: bytes.toString('base64'),
        digest: digestBytes(bytes),
      });
    }
  }
  return output;
};

export const verifiedArtifact = (artifact: PacketArtifact) => {
  const bytes = Buffer.from(artifact.bytes, 'base64');
  if (digestBytes(bytes) !== artifact.digest) throw new Error('Reviewed artifact bytes changed.');
  return bytes;
};

const countPages = async (artifact: PacketArtifact): Promise<number | null> => {
  const bytes = verifiedArtifact(artifact);
  if (artifact.mimeType === mimeTypes.pdf) {
    const { PDFDocument } = await import('pdf-lib');
    return (await PDFDocument.load(bytes, { updateMetadata: false })).getPageCount();
  }
  const app = readZip(bytes).find((entry) => entry.name === 'docProps/app.xml');
  const pages = /<Pages>(\d+)<\/Pages>/.exec(app?.data.toString('utf8') ?? '')?.[1];
  return pages ? Number(pages) : null;
};

// Page counts come from the frozen bytes themselves, so earlier approvals need no stored field.
// PDF counts are exact. DOCX counts are the formatted layout's estimate; Word may differ.
export const artifactPages = async (
  artifacts: PacketArtifact[],
): Promise<Record<string, number>> => {
  const pages: Record<string, number> = {};
  for (const artifact of artifacts) {
    let count = pageCounts.get(artifact.digest);
    if (!count) {
      count = countPages(artifact).catch(() => null);
      pageCounts.set(artifact.digest, count);
      if (pageCounts.size > 500) pageCounts.delete(pageCounts.keys().next().value!);
    }
    const value = await count;
    if (value !== null) pages[artifact.digest] = value;
  }
  return pages;
};

// Renders the formatted PDFs without storing them, so agents can fit the resume to one page.
export const checkLayout = async (
  packet: Packet,
  {
    fonts = systemFonts(),
    sources = ['resume', 'coverLetter'],
    pdf,
    onePageResume,
    linePreview,
  }: RenderOptions & { linePreview?: PacketArtifact['source'] } = {},
): Promise<LayoutReport> => {
  const { formattedPdf } = await import('./documents/pdf.ts');
  const warnings: string[] = [];
  const usedFonts: LayoutReport['fonts'] = {};
  const lines: RenderedLine[] = [];
  const count = (source: 'resume' | 'coverLetter') =>
    formattedPdf(
      packet[source],
      source,
      fonts,
      pdf,
      linePreview === source ? lines : undefined,
    ).then(
      (rendered) => {
        usedFonts[source] = rendered.fonts;
        return rendered.pages;
      },
      (error: unknown) => {
        warnings.push(error instanceof Error ? error.message : String(error));
        return null;
      },
    );
  const resumePages = sources.includes('resume') ? await count('resume') : null;
  const coverLetterPages = sources.includes('coverLetter') ? await count('coverLetter') : null;
  if (resumePages !== null && resumePages > resumePageTarget && (onePageResume || !pdf?.style))
    warnings.push(resumePageWarning(resumePages));
  const previewed = linePreview === 'resume' ? resumePages : coverLetterPages;
  return {
    resumePages,
    coverLetterPages,
    warnings,
    fonts: usedFonts,
    ...(linePreview && previewed !== null ? { lines } : {}),
  };
};

export const digestBytes = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const resumePageTarget = 1;
export const resumePageWarning = (pages: number) =>
  `The resume runs to ${pages} pages in the formatted layout. The target is one page.`;

export { systemFonts, type FontSearch } from './documents/font-search.ts';

/** PDF font families with all four styles in a fonts folder, such as the data folder's. */
export const customFontFamilies = async (folder: string) => {
  const [{ completeFamilies }, { folderFonts }] = await Promise.all([
    import('./documents/font-choice.ts'),
    import('./documents/font-search.ts'),
  ]);
  return completeFamilies(await folderFonts(folder));
};

export interface RenderOptions {
  /** Fallback fonts for characters the bundled fonts lack. Defaults to installed system fonts. */
  fonts?: FontSearch;
  sources?: ('resume' | 'coverLetter')[];
  pdf?: PdfLayout;
  onePageResume?: boolean;
}

const mimeTypes = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const pageCounts = new Map<string, Promise<number | null>>();

export interface LayoutReport {
  lines?: RenderedLine[];
  fonts: Partial<Record<PacketArtifact['source'], string[]>>;
  resumePages: number | null;
  coverLetterPages: number | null;
  warnings: string[];
}
