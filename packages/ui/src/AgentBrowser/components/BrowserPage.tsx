import { useCallback, useEffect, useRef } from 'react';
import type { BrowserFrame } from '@pitchcrew/core';
import type { AgentBrowserProps, BrowserControl } from '../types.ts';
import type { useBrowserSize } from '../hooks/useBrowserSize.ts';
import { BrowserView } from './BrowserView.tsx';
import { BrowserDialog } from './BrowserDialog.tsx';
import { BrowserPlaceholder } from './BrowserPlaceholder.tsx';
import { isBlankBrowserPage } from '../page-state.ts';
import { BrowserWarning } from './BrowserWarning.tsx';
export const BrowserPage = ({
  browserPanel,
  viewport: { attach, size },
  control,
  frame,
  zoom,
  panView,
}: Pick<AgentBrowserProps, 'browserPanel'> & {
  viewport: ReturnType<typeof useBrowserSize>;
  control: BrowserControl;
  frame: BrowserFrame | null;
  zoom: number;
  panView: boolean;
}) => {
  const restoreFocus = useRef(false);
  const showView = Boolean(frame?.screenshot && !isBlankBrowserPage(frame.url, frame.title));
  const takeFocus = useCallback(() => {
    if (!restoreFocus.current) return false;
    restoreFocus.current = false;
    return true;
  }, []);
  const rememberFocus = useCallback((focused: boolean) => {
    restoreFocus.current = focused;
  }, []);
  useEffect(() => {
    if (!showView && (!control.leaseId || panView || frame?.status !== 'loading'))
      restoreFocus.current = false;
  }, [showView, control.leaseId, panView, frame?.status]);
  return (
    <div className="browser-panel-body">
      <BrowserWarning warning={frame?.warning} control={control} />
      {frame?.status === 'fallback' ? (
        <output className="quiet block px-4">Browser view is updating at a reduced rate.</output>
      ) : null}
      <div className="browser-live-view" ref={attach}>
        {showView && frame ? (
          <BrowserView
            size={size}
            frame={frame}
            manual={!!control.leaseId}
            control={control}
            name={browserPanel.role!.name}
            zoom={zoom}
            panView={panView}
            takeFocus={takeFocus}
            rememberFocus={rememberFocus}
          />
        ) : (
          <BrowserPlaceholder
            loading={
              control.working ||
              frame?.status === 'loading' ||
              (browserPanel.session?.status === 'open' && !frame)
            }
            opened={browserPanel.session?.status === 'open'}
            name={browserPanel.role!.name}
            control={control}
          />
        )}
      </div>
      {frame?.dialog ? (
        <BrowserDialog
          key={`${frame.dialog.type}:${frame.dialog.message}`}
          dialog={frame.dialog}
          control={control}
        />
      ) : null}
    </div>
  );
};
