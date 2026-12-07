import { MarkdownNotePreview } from '@/components/MarkdownContent/components/MarkdownNotePreview.tsx';

export const ProposedNotePreview = ({ content }: { content: string }) => (
  <MarkdownNotePreview label="Proposed note" content={content} className="user-question-note" />
);
