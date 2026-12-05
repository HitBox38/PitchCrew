/** Narrow, user-only Electron bridge; no filesystem, process or URL arguments. */
export interface DesktopUpdateState {
  enabled: boolean;
  currentVersion: string;
  status:
    | 'idle'
    | 'checking'
    | 'available'
    | 'downloading'
    // Side by side on Windows: the download's checksum, then unpacking the new version beside this one.
    | 'verifying'
    | 'staging'
    | 'downloaded'
    | 'installing'
    | 'current'
    | 'error'
    | 'disabled';
  availableVersion: string | null;
  downloadedVersion: string | null;
  /** Progress of `downloading`, `verifying` or `staging`, from 0 to 100. */
  downloadPercent: number | null;
  checkedAt: string | null;
  message: string;
}

export interface DesktopUpdateBridge {
  getState(): Promise<DesktopUpdateState>;
  check(): Promise<DesktopUpdateState>;
  download(): Promise<DesktopUpdateState>;
  install(): Promise<DesktopUpdateState>;
  subscribe(listener: (state: DesktopUpdateState) => void): () => void;
}
