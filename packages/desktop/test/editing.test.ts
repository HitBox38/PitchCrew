import type { WebContents } from 'electron';
import { expect, test, vi } from 'vitest';
import { installEditing } from '../src/editing.ts';

const fixture = () => {
  const origin = 'http://127.0.0.1:4417';
  const mainFrame = { origin };
  const session = {
    listWordsInSpellCheckerDictionary: vi.fn(async () => ['Fictionalville']),
    addWordToSpellCheckerDictionary: vi.fn(() => true),
    removeWordFromSpellCheckerDictionary: vi.fn(() => true),
  };
  const contents = {
    mainFrame,
    session,
    isDestroyed: () => false,
    on: vi.fn(),
    send: vi.fn(),
    ipc: { handle: vi.fn() },
    paste: vi.fn(),
    pasteAndMatchStyle: vi.fn(),
    replaceMisspelling: vi.fn(),
  };
  installEditing(contents as unknown as WebContents, origin);
  const context = contents.on.mock.calls.find(([name]) => name === 'context-menu')![1];
  const navigate = contents.on.mock.calls.find(([name]) => name === 'did-start-navigation')![1];
  const action = contents.ipc.handle.mock.calls[0][1];
  const open = async (overrides = {}) => {
    const calls = contents.send.mock.calls.length;
    await context(
      {},
      {
        frame: mainFrame,
        isEditable: true,
        editFlags: { canPaste: true },
        spellcheckEnabled: false,
        misspelledWord: 'recieve',
        dictionarySuggestions: ['receive'],
        selectionText: 'recieve',
        ...overrides,
      },
    );
    return contents.send.mock.calls.length > calls ? contents.send.mock.lastCall?.[1] : undefined;
  };
  const run = (id: number, command: unknown, senderFrame = mainFrame) =>
    action({ senderFrame }, id, command);
  return { contents, session, open, run, navigate };
};

test('only a current native suggestion can replace a misspelling, once', async () => {
  const { contents, open, run } = fixture();
  const first = await open({ dictionarySuggestions: ['', 'receive', 'receive', 'relieve'] });
  expect(first).toMatchObject({ dictionary: 'add', suggestions: ['receive', 'relieve'] });
  expect(JSON.stringify(first)).not.toContain('recieve');
  expect(run(first.id, 'arbitrary replacement')).toBe(false);
  const second = await open();
  expect(run(first.id, 0)).toBe(false);
  expect(run(second.id, 0)).toBe(true);
  expect(run(second.id, 0)).toBe(false);
  expect(contents.replaceMisspelling).toHaveBeenCalledExactlyOnceWith('receive');
});

test('dictionary commands use only the indicated word and leave passwords alone', async () => {
  const { session, open, run } = fixture();
  const add = await open();
  expect(run(add.id, 'dictionary')).toBe(true);
  expect(session.addWordToSpellCheckerDictionary).toHaveBeenCalledExactlyOnceWith('recieve');
  const remove = await open({ misspelledWord: '', selectionText: 'Fictionalville ' });
  expect(remove.dictionary).toBe('remove');
  expect(run(remove.id, 'dictionary')).toBe(true);
  expect(session.removeWordFromSpellCheckerDictionary).toHaveBeenCalledExactlyOnceWith(
    'Fictionalville',
  );
  const password = await open({ formControlType: 'input-password' });
  expect(password).toMatchObject({ dictionary: null, suggestions: [] });
  expect(run(password.id, 'dictionary')).toBe(false);
});

test('paste is scoped to the trusted main frame and the active editable menu', async () => {
  const { contents, open, run, navigate } = fixture();
  const foreign = { origin: 'https://example.com' };
  expect(await open({ frame: foreign })).toBeUndefined();
  expect(await open({ isEditable: false })).toBeNull();
  const menu = await open();
  expect(run(menu.id, 'paste', foreign)).toBe(false);
  expect(run(menu.id, 'dismiss')).toBe(true);
  expect(run(menu.id, 'paste')).toBe(false);
  const stale = await open();
  navigate({ isMainFrame: true, isSameDocument: false });
  expect(run(stale.id, 'paste')).toBe(false);
  const disabled = await open({ editFlags: { canPaste: false } });
  expect(run(disabled.id, 'paste')).toBe(false);
  expect(contents.paste).not.toHaveBeenCalled();
  const enabled = await open();
  expect(run(enabled.id, 'pastePlain')).toBe(true);
  expect(contents.pasteAndMatchStyle).toHaveBeenCalledOnce();
});
