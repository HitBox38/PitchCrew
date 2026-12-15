import type { DesktopBrowserBridge } from '@pitchcrew/core/native-browser';
import type { DesktopBootBridge, DesktopBootPhase } from '@pitchcrew/core/desktop-startup';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  DesktopEditingBridge,
  DesktopTextMenu,
  DesktopStartupBridge,
  DesktopUpdateBridge,
  DesktopUpdateState,
} from '@pitchcrew/core';
import { updateChannels } from './updates/ipc.ts';
import { createLinkFeedbackBridge } from './link-feedback.ts';
import { bootChannels } from './boot-channels.ts';

/** The local startup page gets only its step feed; main answers only that page's main frame. */
const exposeBootBridge = () => {
  const boot: DesktopBootBridge = {
    subscribe: (listener) => {
      let pushed = false;
      const receive = (_event: unknown, phases: DesktopBootPhase[]) => {
        pushed = true;
        listener(phases);
      };
      ipcRenderer.on(bootChannels.phase, receive);
      // Replays steps sent before the page subscribed; a newer push wins over the reply.
      void ipcRenderer.invoke(bootChannels.state).then((phases: DesktopBootPhase[] | null) => {
        if (!pushed && phases) listener(phases);
      });
      return () => {
        ipcRenderer.removeListener(bootChannels.phase, receive);
      };
    },
  };
  contextBridge.exposeInMainWorld('pitchcrewBoot', boot);
};

const exposeAppBridges = () => {
  const editing: DesktopEditingBridge = {
    subscribe: (listener) => {
      const receive = (_event: unknown, menu: DesktopTextMenu | null) => listener(menu);
      ipcRenderer.on('pitchcrew:text-menu', receive);
      return () => ipcRenderer.removeListener('pitchcrew:text-menu', receive);
    },
    run: (id, action) => ipcRenderer.invoke('pitchcrew:text-action', id, action),
  };
  contextBridge.exposeInMainWorld('pitchcrewEditing', editing);
  contextBridge.exposeInMainWorld('pitchcrewSetAskOnClose', (enabled: boolean) =>
    ipcRenderer.send('pitchcrew:ask-on-close', enabled),
  );
  const updates: DesktopUpdateBridge = {
    getState: () => ipcRenderer.invoke(updateChannels.state),
    check: () => ipcRenderer.invoke(updateChannels.check),
    download: () => ipcRenderer.invoke(updateChannels.download),
    install: () => ipcRenderer.invoke(updateChannels.install),
    subscribe: (listener) => {
      const receive = (_event: unknown, state: DesktopUpdateState) => listener(state);
      ipcRenderer.on(updateChannels.changed, receive);
      return () => {
        ipcRenderer.removeListener(updateChannels.changed, receive);
      };
    },
  };
  contextBridge.exposeInMainWorld('pitchcrewUpdates', updates);
  const startup: DesktopStartupBridge = {
    getTiming: () => ipcRenderer.invoke('pitchcrew:startup:timing'),
  };
  contextBridge.exposeInMainWorld('pitchcrewStartup', startup);
  const browser: DesktopBrowserBridge = {
    capture: (id) => ipcRenderer.invoke('pitchcrew:browser:capture', id),
    pickElement: (id) => ipcRenderer.invoke('pitchcrew:browser:pick', id),
    cancelPick: (id) => ipcRenderer.invoke('pitchcrew:browser:pick-cancel', id),
    saveArtifact: (kind, data) => ipcRenderer.invoke('pitchcrew:browser:save-artifact', kind, data),
    copyCapture: (data) => ipcRenderer.invoke('pitchcrew:browser:copy-capture', data),
    revealArtifact: (path) => ipcRenderer.invoke('pitchcrew:browser:reveal-artifact', path),
    floating: (id, open) => ipcRenderer.invoke('pitchcrew:browser:floating', id, open),
    subscribeState: (receive) => {
      const listener = (_event: unknown, state: Parameters<typeof receive>[0]) => receive(state);
      ipcRenderer.on('pitchcrew:browser:state', listener);
      return () => ipcRenderer.removeListener('pitchcrew:browser:state', listener);
    },
    views: () => ipcRenderer.invoke('pitchcrew:browser:views'),
    registerView: (token, contentsId) =>
      ipcRenderer.invoke('pitchcrew:browser:register-view', token, contentsId),
    subscribeViews: (receive) => {
      const listener = (_event: unknown, views: Parameters<typeof receive>[0]) => receive(views);
      ipcRenderer.on('pitchcrew:browser:views-changed', listener);
      return () => ipcRenderer.removeListener('pitchcrew:browser:views-changed', listener);
    },
    profiles: (id, command) => ipcRenderer.invoke('pitchcrew:browser:profiles', id, command),
    identify: () => ipcRenderer.invoke('pitchcrew:browser:identity'),
    focusPage: (id) => ipcRenderer.invoke('pitchcrew:browser:focus-page', id),
    focusControls: (id, focused) =>
      ipcRenderer.invoke('pitchcrew:browser:focus-controls', id, focused),
    mount: (id, bounds) => ipcRenderer.invoke('pitchcrew:browser:mount', id, bounds),
    find: (id, text, forward) => ipcRenderer.invoke('pitchcrew:browser:find', id, text, forward),
    subscribeShortcuts: (receive) => {
      const listener = (_event: unknown, shortcut: { id: string; key: string; shift: boolean }) =>
        receive(shortcut);
      ipcRenderer.on('pitchcrew:browser:shortcut', listener);
      return () => ipcRenderer.removeListener('pitchcrew:browser:shortcut', listener);
    },
  };
  contextBridge.exposeInMainWorld('pitchcrewBrowser', browser);

  contextBridge.exposeInMainWorld('pitchcrewLinks', createLinkFeedbackBridge(ipcRenderer));
};

const startupPage = location.protocol === 'file:';
if (startupPage) exposeBootBridge();
else exposeAppBridges();

// Keep Electron APIs isolated; only narrow bridges and layout attributes reach the page.
window.addEventListener('DOMContentLoaded', () => {
  const root = document.documentElement;
  root.dataset.desktop = process.platform;
  if (startupPage) return;
  const syncTheme = () => {
    const theme = root.dataset.theme;
    if (theme !== 'light' && theme !== 'dark') return;
    let source = 'system';
    try {
      const saved = localStorage.getItem('pitchcrew-theme');
      if (saved === 'light' || saved === 'dark') source = saved;
    } catch {
      /* Match the renderer's system fallback when storage is unavailable. */
    }
    ipcRenderer.send('pitchcrew:theme', theme, source);
  };
  new MutationObserver(syncTheme).observe(root, {
    attributes: true,
    attributeFilter: ['data-theme'],
  });
  syncTheme();
  ipcRenderer.on('pitchcrew:fullscreen', (_event, fullscreen: boolean) => {
    root.dataset.fullscreen = String(fullscreen);
  });
});
