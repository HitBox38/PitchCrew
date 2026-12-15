import { redo, redoDepth, selectAll, undo, undoDepth } from '@codemirror/commands';
import { ViewPlugin } from '@codemirror/view';
import { editorActions } from './editor-actions.ts';

export const codeMirrorActions = ViewPlugin.define((view) => {
  editorActions.set(view.contentDOM, {
    get canUndo() {
      return undoDepth(view.state) > 0;
    },
    get canRedo() {
      return redoDepth(view.state) > 0;
    },
    get hasSelection() {
      return view.state.selection.ranges.some((range) => !range.empty);
    },
    get hasContent() {
      return view.state.doc.length > 0;
    },
    ownsSelection: true,
    undo: () => undo(view),
    redo: () => redo(view),
    selectAll: () => selectAll(view),
    delete: () => {
      if (view.state.selection.ranges.some((range) => !range.empty))
        view.dispatch(view.state.replaceSelection(''), { userEvent: 'delete.selection' });
    },
  });
  return { destroy: () => editorActions.delete(view.contentDOM) };
});
