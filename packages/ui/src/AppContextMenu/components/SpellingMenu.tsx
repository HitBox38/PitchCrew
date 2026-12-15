import { BookMinus, BookPlus, SpellCheck } from 'lucide-react';
import {
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
} from '@pitchcrew/design-system/context-menu';
import type { DesktopTextMenu } from '@pitchcrew/core';
import type { EditorMenu } from '../editing.ts';

type Props = { menu: DesktopTextMenu; run: EditorMenu['run'] };

export const SpellingMenu = ({ menu, run }: Props) => (
  <>
    <ContextMenuGroup aria-label="Spelling suggestions">
      {menu.suggestions.map((word, index) => (
        <ContextMenuItem key={word} onClick={() => run(index)}>
          <SpellCheck /> {word}
        </ContextMenuItem>
      ))}
      <ContextMenuItem onClick={() => run('dictionary')}>
        {menu.dictionary === 'add' ? (
          <>
            <BookPlus /> Add to dictionary
          </>
        ) : (
          <>
            <BookMinus /> Remove from dictionary
          </>
        )}
      </ContextMenuItem>
    </ContextMenuGroup>
    <ContextMenuSeparator />
  </>
);
