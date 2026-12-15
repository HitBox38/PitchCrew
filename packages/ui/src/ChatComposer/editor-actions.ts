import {
  $selectAll,
  CAN_REDO_COMMAND,
  CAN_UNDO_COMMAND,
  COMMAND_PRIORITY_LOW,
  mergeRegister,
  REDO_COMMAND,
  REMOVE_TEXT_COMMAND,
  UNDO_COMMAND,
  type LexicalEditor,
} from 'lexical';
import { editorActions, type EditorActions } from '../lib/editor-actions.ts';

export const registerEditorActions = (editor: LexicalEditor) => {
  const actions: EditorActions = {
    canUndo: false,
    canRedo: false,
    undo: () => editor.dispatchCommand(UNDO_COMMAND, undefined),
    redo: () => editor.dispatchCommand(REDO_COMMAND, undefined),
    delete: () => editor.dispatchCommand(REMOVE_TEXT_COMMAND, null),
    selectAll: () =>
      editor.update(() => {
        $selectAll();
      }),
  };
  return mergeRegister(
    editor.registerRootListener((root) => {
      if (!root) return;
      editorActions.set(root, actions);
      return () => {
        editorActions.delete(root);
      };
    }),
    editor.registerCommand(
      CAN_UNDO_COMMAND,
      (enabled) => {
        actions.canUndo = enabled;
        return false;
      },
      COMMAND_PRIORITY_LOW,
    ),
    editor.registerCommand(
      CAN_REDO_COMMAND,
      (enabled) => {
        actions.canRedo = enabled;
        return false;
      },
      COMMAND_PRIORITY_LOW,
    ),
  );
};
