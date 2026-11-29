import { adapters } from '@pitchcrew/adapters';
import type { ChatContext, ChatResult } from '@pitchcrew/core';
import { vi } from 'vitest';

export const heldTurns = () => {
  const turns: { context: ChatContext; token: string; complete: () => void }[] = [];
  vi.spyOn(adapters.demo, 'chat').mockImplementation(
    (context) =>
      new Promise<ChatResult>((resolve, reject) => {
        context.signal.addEventListener('abort', () => reject(new Error('Stopped')), {
          once: true,
        });
        turns.push({
          context,
          token: context.mcp.env.PITCHCREW_RUN_TOKEN,
          complete: () => resolve({ reply: 'Fixture result' }),
        });
      }),
  );
  return turns;
};
