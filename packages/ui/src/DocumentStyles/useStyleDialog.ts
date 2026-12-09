import {
  defaultDocumentStyle,
  defaultPdfFont,
  type PaperSize,
  type PdfFont,
} from '@pitchcrew/core/document-styles';
import type { Card } from '@pitchcrew/core';
import { useState } from 'react';
import type { Action } from '@/WorkspaceStore/index.ts';
import type { ViewerFile } from '@/FileViewer/types.ts';
import type { PreviewDocument } from './preview-files.ts';
import { useDocumentStylePreviews } from './useDocumentStylePreviews.ts';

export interface DocumentStyleControlProps {
  card: Card;
  action: Action;
  busy?: boolean;
  writer?: string;
  offer?: boolean;
  onWord?: () => void;
  onShorten?: () => void;
}

export const useStyleDialog = (
  { card, action, busy, onWord, onShorten }: DocumentStyleControlProps,
  close: () => void,
) => {
  const [selected, select] = useState(card.documentStyle?.style ?? defaultDocumentStyle);
  const [paper, setPaper] = useState<PaperSize | undefined>(card.documentStyle?.paper);
  const [font, setFont] = useState<PdfFont>(card.documentStyle?.font ?? defaultPdfFont);
  const [source, setSource] = useState<PreviewDocument>('resume');
  const [content, setContent] = useState<'sample' | 'draft'>('sample');
  const [file, setFile] = useState<ViewerFile>();
  const [saving, setSaving] = useState(false);
  const { results, loading, error, last } = useDocumentStylePreviews(
    card,
    content,
    selected,
    paper,
    font,
  );
  const blocked = results.some((result) =>
    result.reports.some((report) => report.status === 'blocked'),
  );
  const longResume = results.some(
    (result) =>
      result.artifacts.some(
        (item) => item.source === 'resume' && (result.pages[item.digest] ?? 0) > 1,
      ) ||
      result.reports.some(
        (report) =>
          report.name === 'resume.pdf' &&
          report.findings.some(
            (finding) => finding.check === 'layout' && finding.severity === 'error',
          ),
      ),
  );
  const canSave = !busy && !saving && !loading && !error;
  const save = () => {
    if (!canSave) return;
    setSaving(true);
    void action(
      `/cards/${card.id}/document-style`,
      'PUT',
      { style: selected, paper: last?.requiredPaper ? undefined : paper, font },
      'PDF style saved for this job',
    ).then(close, () => setSaving(false));
  };
  return {
    source,
    setSource,
    content,
    setContent,
    file,
    setFile,
    saving,
    selected,
    select,
    save,
    canSave,
    results,
    loading,
    error,
    paper: last?.requiredPaper ?? paper ?? last?.pdf.paper ?? 'letter',
    setPaper,
    font,
    setFont,
    requiredPaper: last?.requiredPaper,
    fonts: last?.fonts ?? [],
    hasDraft: !!card.packet,
    word:
      content === 'draft' && blocked && last?.wordAccepted && onWord
        ? () => {
            close();
            onWord();
          }
        : undefined,
    shorten:
      content === 'draft' && longResume && onShorten
        ? () => {
            close();
            onShorten();
          }
        : undefined,
    compact:
      content === 'draft' && longResume && selected === 'roomy'
        ? () => select('compact')
        : undefined,
  };
};

export type StyleDialogModel = ReturnType<typeof useStyleDialog>;
