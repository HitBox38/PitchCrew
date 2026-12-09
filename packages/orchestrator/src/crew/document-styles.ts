import { digestPacket, exportApprovalRequest, invalidateApprovals } from '@pitchcrew/board';
import type {
  ArtifactLayout,
  Card,
  DocumentStylePreview,
  DocumentStyleSettings,
  Packet,
  PdfStyle,
} from '@pitchcrew/core';
import { defaultPdfFont, paperSizeLabels } from '@pitchcrew/core';
import {
  artifactPages,
  customFontFamilies,
  prepareVerifiedArtifacts,
  systemFonts,
  type RenderOptions,
} from '@pitchcrew/packet';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { CrewContext } from './types.ts';
import { documentStyleRequirements, regionalPaper } from './document-style-requirements.ts';
import { documentStyleSample } from './document-style-sample.ts';

type Workspace = Pick<CrewContext, 'board' | 'directory'>;
type Rendered = Awaited<ReturnType<typeof prepareVerifiedArtifacts>>;
type CachedPdf = { rendered: Promise<Rendered>; expires: number };
const previews = new WeakMap<Workspace['board'], Map<string, CachedPdf>>();

export const jobDocumentOptions = (
  directory: string,
  card?: Card,
  selection = card?.documentStyle,
): RenderOptions => {
  const fonts = systemFonts({ folders: [join(directory, 'fonts')] });
  if (!card) return { fonts };
  const { paper, onePageResume } = documentStyleRequirements(card);
  return {
    fonts,
    pdf:
      selection || paper
        ? {
            style: selection?.style,
            paper: paper ?? selection?.paper ?? regionalPaper(),
            font: selection?.font,
          }
        : undefined,
    onePageResume,
  };
};

export const pdfPreviewKey = (card: Card, options: RenderOptions) =>
  JSON.stringify([
    card.id,
    card.packet && digestPacket(card.id, card.packet),
    card.applicationContext?.revision,
    options.pdf,
    options.onePageResume,
  ]);

const cachedPdf = (
  workspace: Workspace,
  key: string,
  render: () => Promise<Rendered>,
): Promise<Rendered> => {
  let cache = previews.get(workspace.board);
  if (!cache) {
    cache = new Map();
    previews.set(workspace.board, cache);
  }
  const now = Date.now();
  const existing = cache.get(key);
  if (existing && existing.expires > now) return existing.rendered;
  cache.delete(key);
  const entries = cache;
  const entry = { rendered: render(), expires: now + 120_000 };
  entries.set(key, entry);
  if (entries.size > 12) entries.delete(entries.keys().next().value!);
  void entry.rendered.then(
    (result) => {
      if (
        entries.get(key) === entry &&
        (result.reports.some((report) => report.status === 'blocked') ||
          result.artifacts.reduce((size, item) => size + item.bytes.length, 0) > 1_500_000)
      )
        entries.delete(key);
    },
    () => {
      if (entries.get(key) === entry) entries.delete(key);
    },
  );
  return entry.rendered;
};

export const renderJobPdf = async (
  workspace: Workspace,
  card: Card,
  packet: Packet,
  options: RenderOptions,
  layout: ArtifactLayout,
) => {
  if (!options.pdf?.style || layout !== 'formatted')
    return prepareVerifiedArtifacts(packet, ['pdf'], layout, options);
  return fontCachedPdf(workspace, pdfPreviewKey(card, options), options, (fonts) =>
    prepareVerifiedArtifacts(packet, ['pdf'], layout, { ...options, fonts }),
  );
};

/** Renders with one snapshot of the fonts, cached until a font file is added, removed or changed. */
const fontCachedPdf = async (
  workspace: Workspace,
  key: string,
  options: RenderOptions,
  render: (fonts: NonNullable<RenderOptions['fonts']>) => Promise<Rendered>,
) => {
  const search = options.fonts ?? systemFonts();
  const font = options.pdf?.font ?? defaultPdfFont;
  const fonts = await search();
  const family = await search(font);
  const fontRevision = await Promise.all(
    [...fonts, ...family].map(async ({ path, face }) => {
      const info = await stat(path).catch(() => undefined);
      return [path, face, info?.size, info?.mtimeMs, info?.ctimeMs];
    }),
  );
  return cachedPdf(workspace, JSON.stringify([key, fontRevision]), () =>
    render(async (name) => (name === font ? family : name ? search(name) : fonts)),
  );
};

export const previewDocumentStyle = async (
  workspace: Workspace,
  card: Card,
  selection: DocumentStyleSettings,
  content: 'sample' | 'draft',
): Promise<DocumentStylePreview> => {
  const requirements = documentStyleRequirements(card);
  const options = jobDocumentOptions(workspace.directory, card, selection);
  const pdf = {
    style: selection.style,
    paper: options.pdf!.paper,
    font: selection.font,
  } satisfies PdfStyle;
  const fonts = await customFontFamilies(join(workspace.directory, 'fonts'));
  const rendered =
    content === 'sample'
      ? await fontCachedPdf(
          workspace,
          JSON.stringify(['sample', pdf]),
          { ...options, pdf },
          (fonts) =>
            prepareVerifiedArtifacts(documentStyleSample, ['pdf'], 'formatted', { pdf, fonts }),
        )
      : await previewDraft(workspace, card, options);
  return {
    ...rendered,
    pdf,
    requiredPaper: requirements.paper,
    pages: await artifactPages(rendered.artifacts),
    wordAccepted: requirements.wordAccepted,
    fonts,
  };
};

const previewDraft = async (workspace: Workspace, card: Card, options: RenderOptions) => {
  if (!card.packet) throw new Error('Draft an application before previewing your documents.');
  const key = pdfPreviewKey(card, options);
  const rendered = await renderJobPdf(workspace, card, card.packet, options, 'formatted');
  const current = workspace.board.get<Card>('card', card.id);
  if (!current.packet || current.deletedAt || key !== pdfPreviewKey(current, options))
    throw new Error('The draft changed during rendering. Preview the current draft.');
  return rendered;
};

export const saveDocumentStyle = (
  board: Workspace['board'],
  cardId: string,
  settings: DocumentStyleSettings,
) =>
  board.db.transaction(() => {
    const card = board.get<Card>('card', cardId);
    if (card.deletedAt) throw new Error('Job not found.');
    if (board.hasActiveRun(cardId))
      throw new Error('Wait for application work to finish before changing the style.');
    const required = documentStyleRequirements(card).paper;
    if (required && settings.paper && settings.paper !== required)
      throw new Error(`The employer requires ${paperSizeLabels[required]} paper.`);
    if (
      card.documentStyle?.style === settings.style &&
      card.documentStyle.paper === settings.paper &&
      // Styles saved before the font setting have no font and already render the default.
      (card.documentStyle.font ?? defaultPdfFont) === (settings.font ?? defaultPdfFont)
    )
      return card.documentStyle;
    if (card.state === 'awaiting_approval') {
      if (exportApprovalRequest(board, card)?.status === 'export_incomplete')
        throw new Error('Retry the unfinished export before changing the style.');
      invalidateApprovals(board, cardId, 'user', new Date().toISOString());
      board.move(
        cardId,
        'agreed',
        'user',
        'PDF style changed. The updated documents need export approval.',
      );
    }
    board.updateCard(cardId, { documentStyle: settings }, 'user', 'Saved PDF style for this job');
    return settings;
  })();
