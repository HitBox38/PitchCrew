import { lazy, Suspense } from 'react';
import type { JsonEditorProps } from './types.ts';

const JsonEditorSurface = lazy(() => import('./components/JsonEditorSurface.tsx'));

export const JsonEditor = (props: JsonEditorProps) => (
  <Suspense fallback={<p className="quiet">Loading editor…</p>}>
    <JsonEditorSurface {...props} />
  </Suspense>
);
