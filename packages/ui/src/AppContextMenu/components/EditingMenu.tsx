import {
  Clipboard,
  ClipboardType,
  Copy,
  Redo2,
  Scissors,
  SpellCheck,
  SquareDashed,
  Trash2,
  Undo2,
} from 'lucide-react';
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@pitchcrew/design-system/context-menu';
import { SpellingMenu } from './SpellingMenu.tsx';
import { DropdownMenuShortcut } from '@pitchcrew/design-system/dropdown-menu';
import { isMac, modKey } from '@/shortcuts.ts';
import type { EditorMenu } from '../editing.ts';

const shortcut = (key: string) => (
  <DropdownMenuShortcut aria-hidden="true">
    {modKey}
    {key}
  </DropdownMenuShortcut>
);

export const EditingMenu = ({ editor }: { editor: EditorMenu }) => {
  const { native, editable, rich, selected, password, run } = editor;
  const hasClipboard = editable || (selected && !password);
  return (
    <>
      {native?.dictionary && editor.spelling && <SpellingMenu menu={native} run={run} />}
      {editable && (
        <>
          <ContextMenuGroup>
            <ContextMenuItem disabled={!editor.canUndo} onClick={() => run('undo')}>
              <Undo2 /> Undo {shortcut('Z')}
            </ContextMenuItem>
            <ContextMenuItem disabled={!editor.canRedo} onClick={() => run('redo')}>
              <Redo2 /> Redo {shortcut(isMac ? '⇧Z' : 'Y')}
            </ContextMenuItem>
          </ContextMenuGroup>
          <ContextMenuSeparator />
        </>
      )}
      {hasClipboard && (
        <>
          <ContextMenuGroup>
            {editable && selected && !password && (
              <ContextMenuItem onClick={() => run('cut')}>
                <Scissors /> Cut {shortcut('X')}
              </ContextMenuItem>
            )}
            {selected && !password && (
              <ContextMenuItem onClick={() => run('copy')}>
                <Copy /> Copy selected text {shortcut('C')}
              </ContextMenuItem>
            )}
            {editable && (
              <ContextMenuItem disabled={native?.canPaste === false} onClick={() => run('paste')}>
                <Clipboard /> Paste {shortcut('V')}
              </ContextMenuItem>
            )}
            {editable && native && rich && !password && (
              <ContextMenuItem disabled={!native.canPaste} onClick={() => run('pastePlain')}>
                <ClipboardType /> Paste as plain text {shortcut(isMac ? '⇧V' : 'Shift V')}
              </ContextMenuItem>
            )}
            {editable && selected && (
              <ContextMenuItem onClick={() => run('delete')}>
                <Trash2 /> Delete
              </ContextMenuItem>
            )}
          </ContextMenuGroup>
          <ContextMenuSeparator />
        </>
      )}
      <ContextMenuGroup>
        <ContextMenuItem disabled={!editor.canSelectAll} onClick={() => run('selectAll')}>
          <SquareDashed /> Select all {shortcut('A')}
        </ContextMenuItem>
        {editor.spelling !== undefined && (
          <ContextMenuItem onClick={() => run('spelling')}>
            <SpellCheck /> {editor.spelling ? 'Turn off spell check' : 'Turn on spell check'}
          </ContextMenuItem>
        )}
      </ContextMenuGroup>
    </>
  );
};
