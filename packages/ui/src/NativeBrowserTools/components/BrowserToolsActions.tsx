import { Camera, PictureInPicture2, Smartphone, Square, Video } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import type { useBrowserDevice } from '@/BrowserDeviceToolbar/useBrowserDevice.ts';
import type { useNativeBrowserTools } from '../hooks/useNativeBrowserTools.ts';
import { browserToolsActionState } from '../presentation.ts';

const recordingIcons = { stop: Square, record: Video };

export const BrowserToolsActions = ({
  model,
  device,
}: {
  model: ReturnType<typeof useNativeBrowserTools>;
  device: ReturnType<typeof useBrowserDevice>;
}) => {
  const { disabled, recordable, recording, tab, screenshot, floating } = model;
  const view = browserToolsActionState({
    disabled,
    recordable,
    recording,
    floating: Boolean(tab?.floating),
  });
  const RecordIcon = recordingIcons[view.record.icon];
  return (
    <div className="browser-tools-actions" data-recording={view.recordingAttr}>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Toggle browser device toolbar"
        title="Devices"
        aria-pressed={device.open}
        disabled={disabled}
        onClick={() => device.setOpen(!device.open)}
      >
        <Smartphone size={14} />
        <span className="browser-tool-label">Devices</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label="Capture browser screenshot"
        title="Screenshot"
        disabled={view.screenshotDisabled}
        onClick={() => void screenshot()}
      >
        <Camera size={14} />
        <span className="browser-tool-label">Screenshot</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={view.record.ariaLabel}
        title={view.record.title}
        disabled={view.record.disabled}
        onClick={view.record.trigger}
      >
        <RecordIcon size={14} />
        <span className="browser-tool-label">{view.record.label}</span>
      </Button>
      <Button
        variant="ghost"
        size="sm"
        aria-label={view.floatAriaLabel}
        aria-pressed={view.floatPressed}
        title="Float in a separate window"
        disabled={view.floatDisabled}
        onClick={() => void floating()}
      >
        <PictureInPicture2 size={14} />
        <span className="browser-tool-label">Float</span>
      </Button>
    </div>
  );
};
