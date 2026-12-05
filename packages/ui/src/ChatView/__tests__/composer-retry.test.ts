import { beforeEach, expect, it, vi } from 'vitest';
import {
  beginComposerSend,
  changeComposer,
  composerState,
  failComposerSend,
  swapComposerDraft,
  useComposerStore,
} from '../composer-state.ts';
import { composerSubmitMode, effectiveComposerMode } from '../composer-retry.ts';

vi.mock('../components/ComposerRecovery.tsx', () => ({ ComposerRecovery: () => null }));
beforeEach(() => useComposerStore.setState({ threads: {} }));

const restored = (mode: 'queue' | 'interrupt') => {
  changeComposer('retry-thread', 'Keep the original message.', []);
  const operation = beginComposerSend('retry-thread', 'message', mode)!;
  failComposerSend('retry-thread', operation.token, 'Response lost');
  swapComposerDraft('retry-thread', composerState('retry-thread').kept[0].id);
  return operation.payload.submission!.id;
};

it.each(['queue', 'interrupt'] as const)(
  'preserves a restored %s action across preferences, idle/busy states and alternate Enter',
  (retryMode) => {
    const id = restored(retryMode);
    const preferred = retryMode === 'queue' ? 'interrupt' : 'queue';
    const retained = composerState('retry-thread').draft.submission!;
    expect(effectiveComposerMode(preferred, retained.intent)).toBe(retryMode);
    for (const busy of [false, true])
      for (const alternate of [false, true])
        expect(
          composerSubmitMode({ busy, sendMode: preferred, retryMode: retained.intent }, alternate),
        ).toBe(retryMode);
    const retry = beginComposerSend('retry-thread', 'message', preferred)!;
    expect(retry.payload.submission).toEqual({ id, intent: retryMode });
  },
);

it('unlocks fresh action choices after an actual payload edit', () => {
  restored('interrupt');
  changeComposer('retry-thread', 'A changed message.', []);
  const retryMode = composerState('retry-thread').draft.submission?.intent;
  expect(retryMode).toBeUndefined();
  expect(effectiveComposerMode('queue', retryMode)).toBe('queue');
  expect(composerSubmitMode({ busy: true, sendMode: 'queue', retryMode }, true)).toBe('interrupt');
});
