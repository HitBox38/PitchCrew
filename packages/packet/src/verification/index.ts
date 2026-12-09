import type { ArtifactLayout, DocumentVerification, Packet, PacketArtifact } from '@pitchcrew/core';
import { IsolatedWorker as Worker } from '@pitchcrew/core/isolated-worker';
import { createHash } from 'node:crypto';
import {
  artifactPages,
  verifiedArtifact,
  renderArtifacts,
  type RenderOptions,
} from '../artifacts.ts';
import { parseMarkdown } from '../documents/markdown.ts';
import { requestedPdfFonts } from '../documents/pdf-styles.ts';
import { visibleText } from '../documents/inline.ts';
export const missingContent = (expected: string, actual: string) => {
  const available = new Map<string, number>();
  for (const c of characters(actual)) available.set(c, (available.get(c) ?? 0) + 1);
  const missing: string[] = [];
  for (const c of characters(expected)) {
    const n = available.get(c) ?? 0;
    if (n) available.set(c, n - 1);
    else missing.push(c);
  }
  return missing.join('');
};

// Cold PDF.js and tsx loads on a busy machine can take longer than a quiet extract.
const verificationTimeoutMs = 45_000;

const verifyDocumentUncached = async (
  artifact: PacketArtifact,
  expected: string | string[],
  timeoutMs = verificationTimeoutMs,
  headings: string[] = [],
  fonts: string[] = [],
): Promise<DocumentVerification> => {
  const report: DocumentVerification = {
    name: artifact.name,
    digest: artifact.digest,
    status: 'verified',
    findings: [],
  };
  try {
    const bytes = verifiedArtifact(artifact);
    if (bytes.length > 10_000_000) throw new Error('Document exceeds the verification size limit.');
    const result = await new Promise<{
      text: string;
      findings: DocumentVerification['findings'];
      pages?: number;
      fonts?: string[];
    }>((resolve, reject) => {
      const worker = new Worker(new URL(`data:text/javascript,${encodeURIComponent(bootstrap)}`), {
        execArgv: [],
        workerData: {
          module: new URL(
            process.env.PITCHCREW_BUNDLE ? './node-extract.mjs' : './extract.ts',
            import.meta.url,
          ).href,
          headings,
          bytes,
          mimeType: artifact.mimeType,
          checkFonts: fonts.length > 0,
        },
        resourceLimits: { maxOldGenerationSizeMb: 256 },
      });
      let settled = false;
      const finish = (
        error?: Error,
        result?: {
          text: string;
          findings: DocumentVerification['findings'];
          pages?: number;
          fonts?: string[];
        },
      ) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        void worker.terminate().then(() => (error ? reject(error) : resolve(result!)), reject);
      };
      const timer = setTimeout(
        () => finish(new Error('Verification timed out. Retry this file.')),
        timeoutMs,
      );
      worker.once('message', (result) => finish(undefined, result));
      worker.once('error', (error) => finish(error));
      worker.once('exit', () =>
        finish(new Error('Verification worker stopped before completing.')),
      );
    });
    if (!result.text.trim())
      report.findings.push({
        severity: 'error',
        check: 'readability',
        message: 'The document has no extractable text.',
      });
    else {
      const missing = (Array.isArray(expected) ? expected : [expected])
        .map((text) => missingContent(text, result.text))
        .sort((a, b) => a.length - b.length)[0];
      if (missing)
        report.findings.push({
          severity: 'error',
          check: 'content',
          message: `Extracted text is missing ${Array.from(missing).length} expected character(s). Check the document or use another format.`,
        });
    }
    if (artifact.source === 'resume' && (result.pages ?? 0) > 1)
      report.findings.push({
        severity: 'warn',
        check: 'layout',
        message: `The resume runs to ${result.pages} pages. The target is one page.`,
      });
    if (fonts.length) report.findings.push(...fontFindings(fonts, result.fonts));
    report.findings.push(...result.findings);
  } catch (error) {
    report.findings.push({
      severity: 'error',
      check: 'readability',
      message: `Essential verification could not finish: ${error instanceof Error ? error.message : 'Unreadable document.'}`,
    });
  }
  report.status = report.findings.some((f) => f.severity === 'error') ? 'blocked' : 'verified';
  return report;
};

export const prepareVerifiedArtifacts = async (
  packet: Packet,
  formats: ('pdf' | 'docx')[],
  layout: ArtifactLayout = 'formatted',
  options: RenderOptions = {},
) => {
  const artifacts: PacketArtifact[] = [];
  const reports: DocumentVerification[] = [];
  for (const format of [...new Set(formats)]) {
    for (const source of options.sources ?? (['resume', 'coverLetter'] as const)) {
      const name =
        `${source === 'resume' ? 'resume' : 'cover_letter'}.${format}` as PacketArtifact['name'];
      try {
        // Each document renders independently so one failure cannot hide a valid alternative.
        const [artifact] = await renderArtifacts(packet, [format], layout, {
          ...options,
          sources: [source],
        });
        const actual = { ...artifact, name, source, layout };
        const checked = await verifyDocument(
          actual,
          expectedDocumentText(packet[source], layout),
          verificationTimeoutMs,
          layout === 'formatted'
            ? parseMarkdown(packet[source])
                .filter((block) => block.kind === 'heading')
                .map((block) => (block.kind === 'heading' ? visibleText(block.runs) : ''))
            : [],
          layout === 'formatted' && format === 'pdf' ? requestedPdfFonts(options.pdf) : [],
        );
        const verification =
          source === 'resume' && (format === 'pdf' || options.onePageResume)
            ? await verifyResumePages(actual, checked, options)
            : checked;
        reports.push(verification);
        if (verification.status === 'verified') artifacts.push({ ...actual, verification });
      } catch (error) {
        reports.push({
          name,
          status: 'blocked',
          findings: [
            {
              severity: 'error',
              check: 'render',
              message: error instanceof Error ? error.message : 'Document rendering failed.',
            },
          ],
        });
      }
    }
  }
  return { artifacts, reports };
};

const verifyResumePages = async (
  artifact: PacketArtifact,
  report: DocumentVerification,
  { pdf, onePageResume }: RenderOptions,
): Promise<DocumentVerification> => {
  if (!pdf?.style && !onePageResume) return report;
  const findings = report.findings.filter(
    (finding) => !finding.message.includes('The target is one page.'),
  );
  const pages = (await artifactPages([artifact]))[artifact.digest];
  if (onePageResume && (pages === undefined || pages > 1))
    findings.push({
      severity: 'error',
      check: 'layout',
      message:
        artifact.name === 'resume.docx'
          ? 'The employer requires a one-page resume. Use a verified one-page PDF or adjust the draft until its Word layout is estimated to fit on one page.'
          : 'The employer requires a one-page resume. Verify a one-page PDF before export.',
    });
  return {
    ...report,
    findings,
    status: findings.some((finding) => finding.severity === 'error') ? 'blocked' : 'verified',
  };
};

export const verifyDocument = async (
  artifact: PacketArtifact,
  expected: string | string[],
  timeoutMs = verificationTimeoutMs,
  headings: string[] = [],
  fonts: string[] = [],
): Promise<DocumentVerification> => {
  // Validate bytes even on a cache hit; metadata must never authorize changed content.
  try {
    verifiedArtifact(artifact);
  } catch {
    return verifyDocumentUncached(artifact, expected, timeoutMs, headings, fonts);
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        artifact.digest,
        artifact.name,
        artifact.mimeType,
        expected,
        timeoutMs,
        headings,
        fonts,
      ]),
    )
    .digest('hex');
  let pending = verifiedCache.get(key);
  if (!pending) {
    pending = verifyDocumentUncached(artifact, expected, timeoutMs, headings, fonts);
    verifiedCache.set(key, pending);
    void pending.then((result) => {
      if (result.status === 'blocked') verifiedCache.delete(key);
    });
    if (verifiedCache.size > 200) verifiedCache.delete(verifiedCache.keys().next().value!);
  }
  return structuredClone(await pending);
};

// PDF.js loads before tsx's hooks, which make its large modules take seconds longer to load. Its
// worker module sets globalThis.pdfjsWorker, so the in-thread worker skips another import.
const bootstrap = `import { parentPort, workerData } from 'node:worker_threads';
if (workerData.mimeType === 'application/pdf') {
  await import(${JSON.stringify(import.meta.resolve('pdfjs-dist/legacy/build/pdf.mjs'))});
  await import(${JSON.stringify(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs'))});
}
${
  process.env.PITCHCREW_BUNDLE
    ? ''
    : `const { register } = await import(${JSON.stringify(import.meta.resolve('tsx/esm/api'))});
register();`
}
const { extractDocument } = await import(workerData.module);
parentPort.postMessage(await extractDocument(workerData.bytes, workerData.mimeType, workerData.headings, workerData.checkFonts));`;

export const expectedDocumentText = (source: string, layout: ArtifactLayout) =>
  layout === 'plain'
    ? source
    : parseMarkdown(source)
        .map((block) =>
          block.kind === 'rule'
            ? ''
            : block.kind === 'list'
              ? block.items.map((item) => visibleText(item.runs)).join('\n')
              : visibleText(block.runs),
        )
        .join('\n');
// Compare content independently of line wrapping, bidi visual order and compatibility glyphs.
// Layout and reading-order judgments remain advisory; this is not an ATS compatibility test.
const characters = (value: string) =>
  Array.from(
    value
      .normalize('NFKC')
      // The same invisible characters the renderer leaves out (cleanText), so they never count as missing.
      .replace(
        /[\s\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069]|\p{Variation_Selector}/gu,
        '',
      ),
  );

// ArialMT, Arial-BoldMT and TimesNewRomanPS-BoldMT all reduce to their family's name.
const fontFamilyKey = (name: string) =>
  name
    .split(/[-,]/)[0]
    .replace(/(?:PS)?(?:MT)?$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

// Every embedded font must be one of the requested fonts; the first is the body font.
const fontFindings = (
  requested: string[],
  embedded: string[] | undefined,
): DocumentVerification['findings'] => {
  if (!embedded)
    return [
      {
        severity: 'warn',
        check: 'font',
        message: 'Embedded fonts could not be checked. Check the fonts in the page preview.',
      },
    ];
  const wanted = new Set(requested.map(fontFamilyKey));
  const other = [
    ...new Set(
      embedded
        .filter((name) => !wanted.has(fontFamilyKey(name)))
        .map((name) => name.split(/[-,]/)[0]),
    ),
  ];
  if (!other.length) return [];
  const [font] = requested;
  const missing = !embedded.some((name) => fontFamilyKey(name) === fontFamilyKey(font));
  return [
    {
      severity: 'warn',
      check: 'font',
      message: `The PDF embeds ${other.join(', ')}, not the requested font ${font}.${missing ? ` ${font} is not installed on this computer in all four styles. Install it, copy its regular, bold, italic and bold italic font files into the fonts folder in the Pitchcrew data folder, or choose another PDF font.` : ''}`,
    },
  ];
};

const verifiedCache = new Map<string, Promise<DocumentVerification>>();
