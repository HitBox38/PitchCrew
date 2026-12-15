import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from 'react';
import type { DesktopTextMenu } from '@pitchcrew/core';
import { editorMenu, textField, writable, type EditorMenu } from '../editing.ts';
import type { BaseUIEvent } from '@base-ui/react/types';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { contextFocusTarget, selectedText } from '../helpers.ts';
import type { ContextMenuContentProps } from '@pitchcrew/design-system/context-menu';
import type { AppContextMenuProps } from '../types.ts';

export const useAppContextMenu = (props: AppContextMenuProps) => {
  const [open, setOpen] = useState(false);
  const [editor, setEditor] = useState<EditorMenu>();
  const pending = useRef<((menu?: DesktopTextMenu) => void) | null>(null);
  useEffect(
    () =>
      window.pitchcrewEditing?.subscribe((menu) => {
        const show = pending.current;
        pending.current = null;
        if (show) show(menu ?? undefined);
        else if (menu) void window.pitchcrewEditing?.run(menu.id, 'dismiss').catch(() => {});
      }),
    [],
  );
  useEffect(() => () => editor?.dismiss(), [editor]);
  useLayoutEffect(() => {
    if (!open) return;
    // Focus moves to the menu on the next animation frame; capture Escape before an underlying
    // field (e.g. BoardSearch) can clear itself and stop propagation before Base UI dismisses it.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      if (editor) setTimeout(editor.close, 0);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [open, editor]);
  const [anchor, setAnchor] = useState<ContextMenuContentProps['anchor']>();
  const [selection, setSelection] = useState('');
  const [link, setLink] = useState('');
  const previousFocus = useRef<HTMLElement | null>(null);
  const managesFocus = useRef(false);
  const captureSelection = (event: MouseEvent<HTMLDivElement>) => {
    pending.current = null;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('[data-native-context-menu]')) return;
    const field = textField(target);
    if (!field && target.closest('[role="menu"]')) return;
    const text = field ? '' : selectedText(target);
    if (!field && !text) return;
    event.stopPropagation();
    // A web browser only exposes its own spelling suggestions in the native menu.
    if (event.shiftKey && !window.pitchcrewEditing) return;
    const { clientX: x, clientY: y } = event;
    const show = (native?: DesktopTextMenu) => {
      if (!target.isConnected || (field && !field.isConnected)) {
        if (native) void window.pitchcrewEditing?.run(native.id, 'dismiss').catch(() => {});
        return;
      }
      managesFocus.current = false;
      previousFocus.current = field ?? contextFocusTarget(target);
      setEditor(field ? editorMenu(field, native) : undefined);
      setSelection(text);
      setLink(field ? '' : (target.closest<HTMLAnchorElement>('a[href]')?.href ?? ''));
      setAnchor({ getBoundingClientRect: () => DOMRect.fromRect({ x, y }) });
      setOpen(true);
    };
    // Chromium supplies spelling and edit flags only for an uncancelled contextmenu.
    if (field && writable(field) && window.pitchcrewEditing && event.isTrusted) {
      pending.current = show;
      return;
    }
    event.preventDefault();
    show();
  };
  const prepare = (event: BaseUIEvent<SyntheticEvent>) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    if (
      target.closest(
        'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="dialog"], [role="menu"], [data-native-context-menu]',
      )
    ) {
      event.preventBaseUIHandler();
      event.stopPropagation();
      return;
    }
    setEditor(undefined);
    setAnchor(undefined);
    previousFocus.current = contextFocusTarget(target);
    setSelection(selectedText(target));
    setLink(target.closest<HTMLAnchorElement>('a[href]')?.href ?? '');
  };
  const perform = (action: () => void) => {
    managesFocus.current = true;
    action();
  };
  return {
    open,
    anchor,
    editor,
    captureSelection,
    selection,
    link,
    prepare,
    finalFocus: () => {
      // Wait until the modal menu releases focus before restoring a selection and editing.
      if (editor) queueMicrotask(editor.finish);
      return managesFocus.current ? false : (previousFocus.current ?? true);
    },
    openChange: (next: boolean) => {
      setOpen(next);
      if (next) managesFocus.current = false;
      else if (editor) setTimeout(editor.close, 0);
    },
    search: () => perform(() => props.setPaletteOpen(true)),
    addJob: () => perform(() => props.setAdd(true)),
    newConversation: () =>
      perform(() => useWorkspaceStore.getState().setCreatingConversation(true)),
    navigate: (view: Parameters<typeof props.go>[0]) => perform(() => props.go(view)),
    refresh: () => void props.reload().catch(() => {}),
  };
};
