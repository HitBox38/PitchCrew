import type { ThemeChoice } from '@/theme.ts';
import { create } from 'zustand';

declare global {
  interface Window {
    pitchcrewSetAskOnClose?: (enabled: boolean) => void;
  }
}

const readAutomaticUpdates = (): boolean => {
  try {
    return localStorage.getItem(updatesKey) !== 'false';
  } catch {
    return true;
  }
};

const readBooleanPreference = (key: string, fallback: boolean): boolean => {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : value === 'true';
  } catch {
    return fallback;
  }
};

const readAnalytics = (): boolean => {
  try {
    return localStorage.getItem(analyticsKey) !== 'false';
  } catch {
    return true;
  }
};

const readTheme = (): ThemeChoice => {
  try {
    const value = localStorage.getItem(themeKey);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    return 'system';
  }
};

const readSound = (): boolean => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(soundKey) ?? 'null');
    return !!value &&
      typeof value === 'object' &&
      'sound' in value &&
      typeof value.sound === 'boolean'
      ? value.sound
      : true;
  } catch {
    return true;
  }
};

const persistBooleanPreference = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, String(value));
  } catch {
    /* The preference still applies for this session when storage is unavailable. */
  }
};

/** Update consent synchronously on storage events without writing back to another tab. */
export const synchronizeTelemetryPreferences = (event: Pick<StorageEvent, 'key' | 'newValue'>) => {
  const keys: Record<string, 'analytics' | 'diagnostics' | 'replay'> = {
    [analyticsKey]: 'analytics',
    [diagnosticsKey]: 'diagnostics',
    [replayKey]: 'replay',
  };
  if (event.key === null) {
    useDevicePreferences.setState({ analytics: true, diagnostics: true, replay: false });
    return;
  }
  const preference = keys[event.key];
  if (!preference) return;
  const fallback = preference !== 'replay';
  useDevicePreferences.setState({
    [preference]: event.newValue === null ? fallback : event.newValue === 'true',
  });
};

const themeKey = 'pitchcrew-theme';
const askOnCloseKey = 'pitchcrew-ask-on-close-v1';
const soundKey = 'pitchcrew-notifications-preferences-v1';
export const analyticsKey = 'pitchcrew-analytics-enabled-v1';
export const diagnosticsKey = 'pitchcrew-diagnostics-enabled-v1';
export const replayKey = 'pitchcrew-replay-enabled-v1';
export const updatesKey = 'pitchcrew-automatic-updates-v1';
export const workingShelfKey = 'pitchcrew-thread-working-shelf-v1';
export const threadWorkspaceKey = 'pitchcrew-thread-workspace-v1';
const jsonFormatOnSaveKey = 'pitchcrew-json-format-on-save-v1';
const jsonFormatOnPasteKey = 'pitchcrew-json-format-on-paste-v1';
const jsonFormatOnTypeKey = 'pitchcrew-json-format-on-type-v1';

interface DevicePreferences {
  workingShelf: boolean;
  setWorkingShelf: (enabled: boolean) => void;
  threadWorkspace: boolean;
  setThreadWorkspace: (enabled: boolean) => void;
  askOnClose: boolean;
  setAskOnClose: (enabled: boolean) => void;
  jsonFormatOnPaste: boolean;
  setJsonFormatOnPaste: (enabled: boolean) => void;
  jsonFormatOnType: boolean;
  setJsonFormatOnType: (enabled: boolean) => void;
  jsonFormatOnSave: boolean;
  setJsonFormatOnSave: (enabled: boolean) => void;
  theme: ThemeChoice;
  sound: boolean;
  analytics: boolean;
  diagnostics: boolean;
  replay: boolean;
  setDiagnostics: (enabled: boolean) => void;
  setReplay: (enabled: boolean) => void;
  automaticUpdates: boolean;
  setAutomaticUpdates: (enabled: boolean) => void;
  setTheme: (theme: ThemeChoice) => void;
  setSound: (sound: boolean) => void;
  setAnalytics: (analytics: boolean) => void;
}

// Keep the existing storage keys so upgrading preserves the user's choices.
export const useDevicePreferences = create<DevicePreferences>((set) => ({
  workingShelf: readBooleanPreference(workingShelfKey, true),
  setWorkingShelf: (workingShelf) => {
    persistBooleanPreference(workingShelfKey, workingShelf);
    set({ workingShelf });
  },
  threadWorkspace: readBooleanPreference(threadWorkspaceKey, false),
  setThreadWorkspace: (threadWorkspace) => {
    persistBooleanPreference(threadWorkspaceKey, threadWorkspace);
    set({ threadWorkspace });
  },
  askOnClose: readBooleanPreference(askOnCloseKey, true),
  setAskOnClose: (askOnClose) => {
    set({ askOnClose });
    persistBooleanPreference(askOnCloseKey, askOnClose);
  },
  jsonFormatOnPaste: readBooleanPreference(jsonFormatOnPasteKey, false),
  setJsonFormatOnPaste: (jsonFormatOnPaste) => {
    set({ jsonFormatOnPaste });
    persistBooleanPreference(jsonFormatOnPasteKey, jsonFormatOnPaste);
  },
  jsonFormatOnType: readBooleanPreference(jsonFormatOnTypeKey, false),
  setJsonFormatOnType: (jsonFormatOnType) => {
    set({ jsonFormatOnType });
    persistBooleanPreference(jsonFormatOnTypeKey, jsonFormatOnType);
  },
  jsonFormatOnSave: readBooleanPreference(jsonFormatOnSaveKey, false),
  setJsonFormatOnSave: (jsonFormatOnSave) => {
    set({ jsonFormatOnSave });
    persistBooleanPreference(jsonFormatOnSaveKey, jsonFormatOnSave);
  },
  theme: readTheme(),
  sound: readSound(),
  analytics: readAnalytics(),
  diagnostics: readBooleanPreference(diagnosticsKey, true),
  replay: readBooleanPreference(replayKey, false),
  setDiagnostics: (diagnostics) => {
    set({ diagnostics });
    persistBooleanPreference(diagnosticsKey, diagnostics);
  },
  setReplay: (replay) => {
    set({ replay });
    persistBooleanPreference(replayKey, replay);
  },
  automaticUpdates: readAutomaticUpdates(),
  setAutomaticUpdates: (automaticUpdates) => {
    set({ automaticUpdates });
    try {
      localStorage.setItem(updatesKey, String(automaticUpdates));
    } catch {
      /* The preference still applies for this session. */
    }
  },
  setAnalytics: (analytics) => {
    set({ analytics });
    try {
      localStorage.setItem(analyticsKey, String(analytics));
    } catch {
      /* The preference still applies for this session when storage is unavailable. */
    }
  },
  setTheme: (theme) => {
    set({ theme });
    try {
      if (theme === 'system') localStorage.removeItem(themeKey);
      else localStorage.setItem(themeKey, theme);
    } catch {
      /* Preferences still apply for this session when storage is unavailable. */
    }
  },
  setSound: (sound) => {
    set({ sound });
    try {
      localStorage.setItem(soundKey, JSON.stringify({ sound }));
    } catch {
      /* Preferences still apply for this session when storage is unavailable. */
    }
  },
}));
