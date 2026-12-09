import type { Card } from '@pitchcrew/core';
import {
  documentStyleIds,
  type DocumentStyleId,
  type DocumentStylePreview,
  type PaperSize,
  type PdfFont,
} from '@pitchcrew/core/document-styles';
import { useEffect, useState } from 'react';
import { api } from '@/api.ts';

type PreviewList = {
  key: string;
  results: DocumentStylePreview[];
  error?: string;
};

export const useDocumentStylePreviews = (
  card: Card,
  content: 'sample' | 'draft',
  selected: DocumentStyleId,
  paper?: PaperSize,
  font?: PdfFont,
) => {
  const { id } = card;
  const style = content === 'draft' ? selected : undefined;
  const draft = content === 'draft' ? card.packet : null;
  const key = JSON.stringify([
    id,
    content,
    style,
    paper,
    font,
    card.applicationContext?.revision,
    draft?.resume,
    draft?.coverLetter,
  ]);
  const [state, setState] = useState<PreviewList>();
  useEffect(() => {
    const controller = new AbortController();
    const styles = style ? [style] : documentStyleIds;
    void Promise.all(
      styles.map(async (styleId) => {
        const result = await api<DocumentStylePreview>(
          `/cards/${id}/document-preview`,
          'POST',
          { content, style: styleId, paper, font },
          controller.signal,
        );
        if (!result) throw new Error('Pitchcrew could not load this preview.');
        return result;
      }),
    ).then(
      (results) => {
        if (!controller.signal.aborted) setState({ key, results });
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setState({
            key,
            results: [],
            error: error instanceof Error ? error.message : 'Preview unavailable.',
          });
      },
    );
    return () => controller.abort();
  }, [content, font, id, key, paper, style]);
  return {
    results: state?.key === key ? state.results : [],
    error: state?.key === key ? state.error : undefined,
    loading: state?.key !== key,
    last: state?.results[0],
  };
};
