type RecordingToolModel = {
  recording: boolean;
  clip: unknown;
  start: () => Promise<void> | void;
  stop: () => void;
  review: () => void;
};

type RecordingToolAction = {
  ariaLabel: string;
  title: string;
  label: string;
  icon: 'stop' | 'record';
  disabled: boolean;
  trigger: () => void;
};

const recordingToolState = (
  recording: RecordingToolModel,
  disabled: boolean,
  recordable: boolean,
  canCapture: boolean,
): RecordingToolAction => {
  if (recording.recording) {
    return {
      ariaLabel: 'Stop browser recording',
      title: 'Stop recording',
      label: 'Stop recording',
      icon: 'stop',
      disabled: false,
      trigger: () => recording.stop(),
    };
  }
  const unavailable =
    disabled || !recordable || typeof MediaRecorder === 'undefined' || !canCapture;
  if (recording.clip) {
    return {
      ariaLabel: 'Review browser recording',
      title: 'Record',
      label: 'Recording',
      icon: 'record',
      disabled: unavailable,
      trigger: () => recording.review(),
    };
  }
  return {
    ariaLabel: 'Record browser page',
    title: 'Record',
    label: 'Record',
    icon: 'record',
    disabled: unavailable,
    trigger: () => void recording.start(),
  };
};

/** Presentation state for the native browser toolbar's action buttons. */
export const browserToolsActionState = ({
  disabled,
  recordable,
  recording,
  floating,
}: {
  disabled: boolean;
  recordable: boolean;
  recording: RecordingToolModel;
  floating: boolean;
}) => {
  const bridge = window.pitchcrewBrowser;
  const canCapture = Boolean(bridge?.capture);
  return {
    recordingAttr: recording.recording || undefined,
    screenshotDisabled: disabled || recording.recording || !canCapture,
    record: recordingToolState(recording, disabled, recordable, canCapture),
    floatAriaLabel: floating ? 'Close separate browser window' : 'Open separate browser window',
    floatPressed: floating,
    floatDisabled: disabled || !bridge?.floating,
  };
};
