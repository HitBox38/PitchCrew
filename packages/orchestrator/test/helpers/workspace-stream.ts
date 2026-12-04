import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { createCrewContext } from '../../src/crew/context.ts';
import { registerChatStream } from '../../src/http/chat-stream.ts';
import type { CrewService } from '../../src/service.ts';

type CrewContext = ReturnType<typeof createCrewContext>;
export type StreamFrame = Record<string, unknown>;
const opened: { directory: string; context: CrewContext }[] = [];

/** A migrated crew context in a temporary folder; `closeCrewContexts` removes it. */
export const crewContext = async (prefix: string) => {
  const directory = await mkdtemp(join(tmpdir(), prefix));
  await mkdir(join(directory, 'profile'));
  const context = createCrewContext(directory, 'http://127.0.0.1:15041', '/fictional/mcp.ts', true);
  opened.push({ directory, context });
  await context.snapshot(); // Finish legacy-conversation migration first.
  return context;
};

export const closeCrewContexts = async () => {
  vi.useRealTimers();
  for (const { directory, context } of opened.splice(0)) {
    context.closing = true;
    context.board.close();
    await rm(directory, { recursive: true, force: true });
  }
};

/** Drives the chat stream route without sockets; `publish` flushes its 40 ms coalescing timer. */
export const chatStreams = (context: CrewContext) => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  let route!: (request: FastifyRequest, reply: FastifyReply) => void;
  const app = {
    get: (_path: string, handler: typeof route) => (route = handler),
  } as unknown as FastifyInstance;
  registerChatStream(app, context as unknown as CrewService, new Set());
  const open = (query: Record<string, string> = { view: 'workspace' }) => {
    const res = Object.assign(new EventEmitter(), {
      destroyed: false,
      // What `write` returns; false models a socket that buffers until `drain`.
      accept: true,
      frames: [] as StreamFrame[],
      setHeader: () => {},
      flushHeaders: () => {},
      write(chunk: string) {
        if (chunk.startsWith('data: ')) res.frames.push(JSON.parse(chunk.slice(6)) as StreamFrame);
        return res.accept;
      },
    });
    route({ query } as FastifyRequest, { hijack: () => {}, raw: res } as unknown as FastifyReply);
    return res;
  };
  const publish = (messagesChanged: boolean) => {
    context.publishChat(messagesChanged);
    vi.advanceTimersByTime(40);
  };
  return { open, publish };
};
