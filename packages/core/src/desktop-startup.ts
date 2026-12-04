/** Numeric launch timings only; no native APIs or process identity reach the renderer. */
interface DesktopStartupTiming {
  duration_ms: number;
  daemon_ready_ms: number;
}

export interface DesktopStartupBridge {
  getTiming(): Promise<DesktopStartupTiming | null>;
}

/**
 * A daemon or launcher boot step. Unknown ids are valid: later steps (such as a storage
 * migration) report themselves before the startup page has a label for them.
 */
export interface DaemonBootPhase {
  id: string;
  detail?: string;
  /** From 0 to 1; only rises within one phase. */
  progress?: number;
}

/** One step shown on the desktop startup page, with milliseconds since the app launched. */
export interface DesktopBootPhase extends DaemonBootPhase {
  elapsedMs: number;
  error?: string;
}

/** The only bridge on the local startup page. Replays phases sent before it subscribed. */
export interface DesktopBootBridge {
  subscribe(listener: (phases: DesktopBootPhase[]) => void): () => void;
}
