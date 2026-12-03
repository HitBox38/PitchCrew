import { createWorkspaceActivity } from './workspace-activity.ts';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import type { CrewService } from '../service.ts';
import { cachedWorkspaceMessages, cachedWorkspaceUserInputs } from '../crew/workspace-sections.ts';

/**
 * Workspace message sections as JSON text. Cached sections keep their identity until they change,
 * so each is serialized once for every open stream; the live transcript revision once per change.
 */
const createWorkspaceSections = (service: CrewService) => {
  const serialized = new WeakMap<object, string>();
  const json = (value: object) => {
    let text = serialized.get(value);
    if (text === undefined) serialized.set(value, (text = JSON.stringify(value)));
    return text;
  };
  let history: { revision: string; threads: object; text: string } | undefined;
  return (): [string, string][] => {
    const { messages, notificationMessages, messageHistory } = cachedWorkspaceMessages(
      service.board,
    );
    const { revision, threads } = messageHistory!;
    if (history?.revision !== revision || history.threads !== threads)
      history = { revision, threads, text: JSON.stringify(messageHistory) };
    return [
      ['messages', json(messages)],
      ['notificationMessages', json(notificationMessages!)],
      ['messageHistory', history.text],
      ['userInputs', json(cachedWorkspaceUserInputs(service.board))],
    ];
  };
};

export const registerChatStream = (
  app: FastifyInstance,
  service: CrewService,
  chatStreams: Set<ServerResponse>,
) => {
  const workspaceSections = createWorkspaceSections(service);
  app.get('/api/chat/stream', (req, reply) => {
    const workspace =
      z.object({ view: z.literal('workspace').optional() }).parse(req.query).view === 'workspace';
    // Keep ownership of the response until disconnect, including Node backpressure.
    reply.hijack();
    const res = reply.raw;
    chatStreams.add(res);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.flushHeaders();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let blocked = false;
    let messagesChanged = true;
    let previousActivity = '';
    // What this stream last handed to `write`, even when the socket buffered it.
    const sent = new Map<string, string>();
    const workspaceActivity = createWorkspaceActivity(service);
    const workspaceFrame = () => {
      const update = service.chatUpdate(false);
      const activity = JSON.stringify(workspaceActivity(update.activityRuns ?? []));
      const fields = [`"streamingMessages":${JSON.stringify(update.streamingMessages)}`];
      if (messagesChanged || activity !== previousActivity)
        fields.push(`"activityRuns":${activity}`);
      previousActivity = activity;
      // Clients merge frames cumulatively, so unchanged sections are omitted.
      if (messagesChanged)
        for (const [key, text] of workspaceSections())
          if (sent.get(key) !== text) {
            sent.set(key, text);
            fields.push(`"${key}":${text}`);
          }
      return `{${fields.join(',')}}`;
    };
    const fullFrame = () => {
      const update = service.chatUpdate(messagesChanged);
      const activity = JSON.stringify(update.activityRuns);
      if (!messagesChanged && activity === previousActivity) delete update.activityRuns;
      previousActivity = activity ?? '';
      return JSON.stringify(update);
    };
    const send = () => {
      timer = undefined;
      if (blocked || res.destroyed) return;
      blocked = !res.write(`data: ${workspace ? workspaceFrame() : fullFrame()}\n\n`);
      messagesChanged = false;
    };
    // Coalesce fast token bursts, and retain only the latest state for slow clients.
    const schedule = () => {
      if (!timer && !blocked && !res.destroyed) timer = setTimeout(send, 40);
    };
    const unsubscribe = service.subscribeChat((changed) => {
      messagesChanged ||= changed;
      schedule();
    });
    res.on('drain', () => {
      blocked = false;
      schedule();
    });
    const heartbeat = setInterval(() => {
      if (!blocked && !res.destroyed) blocked = !res.write(': heartbeat\n\n');
    }, 15000);
    res.on('close', () => {
      chatStreams.delete(res);
      unsubscribe();
      clearTimeout(timer);
      clearInterval(heartbeat);
    });
    send();
  });
};
