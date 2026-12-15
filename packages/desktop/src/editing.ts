import type { WebContents } from 'electron';
import type { DesktopTextMenu } from '@pitchcrew/core';

/** Native context-menu data belongs to one right-click in the workspace main frame. */
export const installEditing = (contents: WebContents, origin: string) => {
  let sequence = 0;
  let current: { menu: DesktopTextMenu; word: string } | undefined;
  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return;
    sequence++;
    current = undefined;
  });
  contents.on('context-menu', async (_event, params) => {
    const id = ++sequence;
    current = undefined;
    if (params.frame !== contents.mainFrame || contents.mainFrame.origin !== origin) return;
    if (!params.isEditable) {
      contents.send('pitchcrew:text-menu', null);
      return;
    }
    const { canUndo, canRedo, canPaste } = params.editFlags;
    // Chromium can supply a genuine misspelling while spellcheckEnabled is false in contenteditable.
    const password = params.formControlType === 'input-password';
    const misspelled = password ? '' : params.misspelledWord;
    const selection = params.selectionText.trim();
    const selected =
      !password && !misspelled && /^\p{L}[\p{L}\p{M}’'-]{0,63}$/u.test(selection) ? selection : '';
    const learned =
      selected &&
      (
        await contents.session.listWordsInSpellCheckerDictionary().catch(() => [] as string[])
      ).includes(selected);
    if (
      id !== sequence ||
      contents.isDestroyed() ||
      params.frame !== contents.mainFrame ||
      contents.mainFrame.origin !== origin
    )
      return;
    const menu: DesktopTextMenu = {
      id,
      canUndo,
      canRedo,
      canPaste,
      dictionary: misspelled ? 'add' : learned ? 'remove' : null,
      suggestions: misspelled
        ? [...new Set(params.dictionarySuggestions.filter(Boolean))].slice(0, 5)
        : [],
    };
    current = { menu, word: misspelled || (learned ? selected : '') };
    contents.send('pitchcrew:text-menu', menu);
  });
  contents.ipc.handle('pitchcrew:text-action', (event, id: unknown, action: unknown) => {
    if (
      !current ||
      id !== current.menu.id ||
      contents.isDestroyed() ||
      event.senderFrame !== contents.mainFrame ||
      contents.mainFrame.origin !== origin
    )
      return false;
    const { menu, word } = current;
    current = undefined;
    if (action === 'dismiss') return true;
    if (action === 'paste' && menu.canPaste) contents.paste();
    else if (action === 'pastePlain' && menu.canPaste) contents.pasteAndMatchStyle();
    else if (action === 'dictionary' && word && menu.dictionary === 'add')
      return contents.session.addWordToSpellCheckerDictionary(word);
    else if (action === 'dictionary' && word && menu.dictionary === 'remove')
      return contents.session.removeWordFromSpellCheckerDictionary(word);
    else if (typeof action === 'number' && Number.isInteger(action) && menu.suggestions[action])
      contents.replaceMisspelling(menu.suggestions[action]);
    else return false;
    return true;
  });
};
