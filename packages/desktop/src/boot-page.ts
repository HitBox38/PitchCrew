import type { DaemonBootPhase, DesktopBootPhase } from '@pitchcrew/core/desktop-startup';
import { ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron';

import { bootChannels } from './boot-channels.ts';

const sameDocument = (value: string | undefined, page: string) => {
  try {
    const url = new URL(value ?? '');
    url.hash = '';
    return url.href === page;
  } catch {
    return false;
  }
};

/**
 * Startup steps for the local startup page. Only the window's main frame showing that page can
 * read them, and a step that repeats moves to the end, so the last entry is always the current one.
 */
export const installBootPage = (window: BrowserWindow, page: string) => {
  const phases: DesktopBootPhase[] = [];
  const showsPage = () =>
    !window.isDestroyed() && sameDocument(window.webContents.mainFrame.url, page);
  const send = () => {
    if (showsPage()) window.webContents.send(bootChannels.phase, phases);
  };
  ipcMain.handle(bootChannels.state, (event: IpcMainInvokeEvent) =>
    !window.isDestroyed() &&
    event.sender === window.webContents &&
    event.senderFrame === window.webContents.mainFrame &&
    sameDocument(event.senderFrame?.url, page)
      ? phases
      : null,
  );
  return {
    phase: ({ id, detail, progress }: DaemonBootPhase) => {
      const index = phases.findIndex((phase) => phase.id === id);
      if (index !== -1) phases.splice(index, 1);
      phases.push({
        id,
        ...(detail !== undefined && { detail }),
        ...(progress !== undefined && { progress }),
        elapsedMs: Math.round(process.uptime() * 1000),
      });
      send();
    },
    /** Starts a new sequence, such as installing an update, with its first step. */
    restart: (phase: DaemonBootPhase) => {
      phases.length = 0;
      phases.push({ ...phase, elapsedMs: Math.round(process.uptime() * 1000) });
      send();
    },
    fail: (message: string) => {
      const current = phases.at(-1);
      if (current) current.error = message;
      else
        phases.push({
          id: 'starting',
          error: message,
          elapsedMs: Math.round(process.uptime() * 1000),
        });
      send();
    },
  };
};
