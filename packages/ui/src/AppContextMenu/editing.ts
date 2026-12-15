import { editorActions } from '@/lib/editor-actions.ts';
import type { DesktopEditingBridge, DesktopTextMenu } from '@pitchcrew/core';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';

declare global {
  interface Window {
    pitchcrewEditing?: DesktopEditingBridge;
  }
}

export const textField = (target: Element) => {
  if (target.matches(':disabled, [aria-disabled="true"]')) return null;
  if (target instanceof HTMLInputElement)
    return ['text', 'search', 'tel', 'url', 'email', 'number', 'password'].includes(target.type)
      ? target
      : null;
  if (target instanceof HTMLTextAreaElement) return target;
  const host = target.closest<HTMLElement>('[contenteditable]');
  return host?.isContentEditable && !host.matches('[aria-disabled="true"]') ? host : null;
};

const isControl = (field: HTMLElement) =>
  field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement;

export const writable = (field: HTMLElement) =>
  !field.matches(':disabled, [aria-disabled="true"], [aria-readonly="true"]') &&
  (isControl(field) ? !field.readOnly : field.isContentEditable);

const supportsSpelling = (field: HTMLElement) =>
  !(field instanceof HTMLInputElement) || field.type === 'text' || field.type === 'search';

// The menu takes focus. Preserve both ends of the selection, including a collapsed caret.
const saveSelection = (field: HTMLElement) => {
  if (isControl(field)) {
    const { selectionStart: start, selectionEnd: end, selectionDirection } = field;
    return () => {
      if (start !== null && end !== null) {
        try {
          field.setSelectionRange(start, end, selectionDirection ?? undefined);
        } catch {
          /* Inputs like email and number do not support programmatic selection ranges. */
        }
      }
    };
  }
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const { anchorNode, anchorOffset, focusNode, focusOffset } = selection;
  return () => {
    if (anchorNode && focusNode && field.contains(anchorNode) && field.contains(focusNode)) {
      try {
        selection.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
      } catch {
        /* A concurrent DOM update may invalidate saved offsets before the menu closes. */
      }
    }
  };
};

const feedback = (message: string) => useWorkspaceStore.getState().setToast(message);

const pasteText = async (field: HTMLElement) => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text || document.activeElement !== field || !writable(field)) return;
    // Let the composer, tags and Markdown editor apply their normal paste rules first.
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', text);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
    if (field.dispatchEvent(event)) document.execCommand('insertText', false, text);
  } catch {
    feedback('Clipboard unavailable. Use the paste keyboard shortcut instead.');
  }
};

type NativeAction = Parameters<DesktopEditingBridge['run']>[1];
type TextAction =
  | Exclude<NativeAction, 'dismiss'>
  | 'copy'
  | 'cut'
  | 'undo'
  | 'redo'
  | 'delete'
  | 'selectAll'
  | 'spelling';

const nativeEdit = async (menu: DesktopTextMenu, command: NativeAction) => {
  try {
    const ok = await window.pitchcrewEditing?.run(menu.id, command);
    if (!ok && command !== 'dismiss') feedback('Could not apply that edit.');
    else if (command === 'dictionary')
      feedback(menu.dictionary === 'add' ? 'Added to dictionary' : 'Removed from dictionary');
  } catch {
    if (command !== 'dismiss') feedback('Could not apply that edit.');
  }
};

const hasSelection = (field: HTMLElement) => {
  if (isControl(field))
    return field.selectionStart === null
      ? document.activeElement === field && !!window.getSelection()?.toString()
      : field.selectionStart !== field.selectionEnd;
  const selection = window.getSelection();
  return (
    !!selection &&
    !selection.isCollapsed &&
    field.contains(selection.anchorNode) &&
    field.contains(selection.focusNode)
  );
};

const pausedSpelling = new WeakSet<HTMLElement>();

export const editorMenu = (field: HTMLElement, native?: DesktopTextMenu) => {
  const actions = editorActions.get(field);
  const restore = actions?.ownsSelection ? undefined : saveSelection(field);
  const password = field instanceof HTMLInputElement && field.type === 'password';
  const selected = actions?.hasSelection ?? hasSelection(field);
  const editable = writable(field);
  const spelling =
    editable &&
    !password &&
    supportsSpelling(field) &&
    (field.spellcheck || pausedSpelling.has(field))
      ? field.spellcheck
      : undefined;
  let queued: TextAction | undefined;
  let settled = false;

  const dismiss = () => {
    if (settled) return;
    settled = true;
    queued = undefined;
    if (native) void nativeEdit(native, 'dismiss');
  };

  const close = () => {
    if (!settled && queued === undefined) dismiss();
  };

  const finish = () => {
    if (settled) return;
    settled = true;
    const command = queued;
    queued = undefined;
    let action: NativeAction = 'dismiss';
    try {
      if (command === undefined || !field.isConnected) return;
      field.focus({ preventScroll: true });
      if (document.activeElement !== field) return;
      restore?.();
      if ((command === 'copy' || command === 'cut') && password) return;
      if (command !== 'selectAll' && command !== 'copy' && !writable(field)) return;
      if (command === 'spelling') {
        field.spellcheck = !field.spellcheck;
        if (field.spellcheck) pausedSpelling.delete(field);
        else pausedSpelling.add(field);
      } else if (command === 'paste' && !native) void pasteText(field);
      else if (
        command === 'paste' ||
        command === 'pastePlain' ||
        command === 'dictionary' ||
        typeof command === 'number'
      )
        action = command;
      else if (actions && command !== 'copy' && command !== 'cut') actions[command]();
      else if (command === 'delete' && !hasSelection(field)) return;
      else document.execCommand(command);
    } finally {
      if (native) void nativeEdit(native, action);
    }
  };

  return {
    native,
    editable,
    rich: field.isContentEditable,
    selected,
    password,
    spelling,
    finish,
    close,
    dismiss,
    run: (command: TextAction) => {
      queued = command;
    },
    canUndo: actions?.canUndo ?? native?.canUndo ?? document.queryCommandEnabled('undo'),
    canRedo: actions?.canRedo ?? native?.canRedo ?? document.queryCommandEnabled('redo'),
    canSelectAll: actions?.hasContent ?? !!(isControl(field) ? field.value : field.textContent),
  };
};

export type EditorMenu = ReturnType<typeof editorMenu>;
