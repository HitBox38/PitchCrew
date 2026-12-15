/** Structured editors own their history and document selection, even when the DOM shows only part of it. */
export type EditorActions = {
  canUndo: boolean;
  canRedo: boolean;
  hasSelection?: boolean;
  hasContent?: boolean;
  ownsSelection?: boolean;
  undo(): void;
  redo(): void;
  delete(): void;
  selectAll(): void;
};

export const editorActions = new WeakMap<HTMLElement, EditorActions>();
