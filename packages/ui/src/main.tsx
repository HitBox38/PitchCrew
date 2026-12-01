import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { AppMotion } from '@/AppMotion/index.tsx';
import '@fontsource-variable/fraunces/full-italic.css';
import '@fontsource-variable/fraunces/full.css';
import '@fontsource/source-sans-3/latin-400.css';
import '@fontsource/source-sans-3/latin-600.css';
// Italic faces: emphasis in notes, chat and documents is real italic, never synthesized.
import '@fontsource/source-sans-3/latin-400-italic.css';
import '@fontsource/source-sans-3/latin-600-italic.css';
import { RouterProvider } from '@tanstack/react-router';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { createAppRouter } from './router.ts';
import { installErrorTracking } from './Analytics/error-tracking.ts';
import { reactErrorHandlers } from './Analytics/react-errors.ts';
import './styles.css';

const router = createAppRouter(undefined, () => useWorkspaceStore.getState().data?.roles);
const stopErrorTracking = installErrorTracking(window);
// Request the workspace while the router is loading the app shell and first page.
const stopWorkspaceSync = useWorkspaceStore.getState().startSync();
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    stopErrorTracking();
    stopWorkspaceSync();
  });
createRoot(document.getElementById('root')!, reactErrorHandlers).render(
  <React.StrictMode>
    <a className="skip-link" href="#main">
      Skip to content
    </a>
    <div className="desktop-titlebar" id="workspace-app-bar-root">
      <span className="desktop-titlebar-brand" aria-hidden="true">
        Pitchcrew
      </span>
    </div>
    <AppMotion>
      <RouterProvider router={router} />
    </AppMotion>
  </React.StrictMode>,
);
