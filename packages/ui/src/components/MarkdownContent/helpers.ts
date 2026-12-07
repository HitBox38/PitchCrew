import remarkGfm from 'remark-gfm';
import remarkParse from 'remark-parse';
import { defaultRehypePlugins } from 'streamdown';
import { unified } from 'unified';

export const safeMarkdownRehypePlugins = Object.entries(defaultRehypePlugins).flatMap(
  ([name, plugin]) => (name === 'raw' ? [] : [plugin]),
);

export const markdownNoteModes = [
  ['rendered', 'Rendered'],
  ['source', 'Source'],
] as const;

export const isMarkdownPath = (path: string) => /\.(?:md|mdx|markdown)$/i.test(path);

export type MarkdownNotePreviewProps = {
  label: string;
  content: string | null;
  emptyLabel?: string;
  defaultMode?: 'rendered' | 'source';
  copyable?: boolean;
  scrollable?: boolean;
  className?: string;
};

type MarkdownNode = {
  type: string;
  children?: readonly MarkdownNode[];
};

const parser = unified().use(remarkParse).use(remarkGfm).freeze();

const scanHidden = (
  nodes: readonly MarkdownNode[] | undefined,
  found: { html: boolean; image: boolean },
) => {
  if (!nodes) return;
  for (const node of nodes) {
    if (node.type === 'html') found.html = true;
    else if (node.type === 'image' || node.type === 'imageReference') found.image = true;
    else if (node.children) scanHidden(node.children, found);
    if (found.html && found.image) return;
  }
};

/** Detects raw HTML/comments or images that Rendered preview suppresses while saving preserves them. */
export const hiddenMarkdownNotice = (content: string): string | null => {
  if (!content.trim()) return null;
  const found = { html: false, image: false };
  scanHidden((parser.parse(content) as MarkdownNode).children, found);
  if (found.html && found.image)
    return 'Raw HTML and images are hidden in preview. Check Source to review the exact text.';
  if (found.html)
    return 'Raw HTML or comments are hidden in preview. Check Source to review the exact text.';
  if (found.image)
    return 'Image URLs are hidden in preview. Check Source to review the exact text.';
  return null;
};
