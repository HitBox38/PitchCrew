import type { AppUpdateInfo, DesktopUpdateState } from '@pitchcrew/core';

const progressLabels: Partial<Record<DesktopUpdateState['status'], string>> = {
  downloading: 'Downloading…',
  verifying: 'Checking download…',
  staging: 'Preparing update…',
};

/** The busy label of a native update step with a percentage, or null when none runs. */
export const desktopUpdateProgress = (state: DesktopUpdateState | null) => {
  const label = state && progressLabels[state.status];
  return label ? `${label} ${state.downloadPercent ?? 0}%` : null;
};

export const updateControl = (
  info: AppUpdateInfo | null,
  desktop: DesktopUpdateState | null,
  dismissed: string | null,
  checking: boolean,
) => {
  const native = desktop?.enabled ? desktop : null;
  const progress = desktopUpdateProgress(native);
  const busy = !!progress || native?.status === 'installing';
  const key = native ? native.availableVersion : info?.latest?.commit;
  const available = !!key && (native ? true : info?.status === 'available');
  const visible = available && (dismissed !== key || busy);
  const checkingNow = native?.status === 'checking' || checking;
  const disabled = busy || checkingNow || (!native && info?.status === 'disabled');
  const label = visible
    ? native?.status === 'installing'
      ? 'Restarting…'
      : progress
        ? progress
        : native?.downloadedVersion
          ? 'Restart to update'
          : 'Download update'
    : checkingNow
      ? 'Checking for updates…'
      : info?.status === 'disabled'
        ? 'Update checks disabled'
        : 'Check for updates';
  // Native and daemon checks can finish separately or observe different published builds.
  const release = native && info?.latest?.version !== native.availableVersion ? null : info?.latest;
  return {
    visible,
    busy,
    disabled,
    checking: checkingNow,
    label,
    native,
    release,
    version: native?.availableVersion ?? release?.version,
    message: native?.message ?? info?.message,
    ready: !!native?.downloadedVersion,
    progress: progress ? (native?.downloadPercent ?? 0) : null,
  };
};

export const currentVersionLabel = (
  info: AppUpdateInfo | null,
  native: DesktopUpdateState | null,
) => {
  if (native?.enabled) return `Version ${native.currentVersion}`;
  if (!info) return 'Loading version…';
  const build = info.current.commit
    ? ` · Build ${info.current.commit.slice(0, 12)}`
    : ' · Build unknown';
  return `Version ${info.current.version}${build}${info.current.packaged ? '' : ' · Source checkout'}`;
};
export const updateStatusMessage = (
  info: AppUpdateInfo | null,
  native: DesktopUpdateState | null,
  loading: boolean,
  error: string | null,
) => {
  if (error) return error;
  if (loading) return 'Checking for updates…';
  return native?.enabled ? native.message : info?.message;
};

const automaticUpdatesDescription = (
  info: AppUpdateInfo | null,
  automatic: boolean,
  automaticAvailable: boolean,
) => {
  if (automaticAvailable)
    return 'Check GitHub when you open Pitchcrew and once an hour. Downloads and installation are your choice.';
  if (!info) return 'Checking whether automatic updates are available…';
  const reason =
    info.status === 'disabled'
      ? info.message
      : 'Automatic checks are inactive in development; you can check manually.';
  return `${reason} Your saved preference is ${automatic ? 'on' : 'off'}.`;
};

export const updateSettingsView = ({
  info,
  native,
  loading,
  error,
  automatic,
}: {
  info: AppUpdateInfo | null;
  native: DesktopUpdateState | null;
  loading: boolean;
  error: string | null;
  automatic: boolean;
}) => {
  const automaticAvailable = !!info?.automatic && info.status !== 'disabled';
  const releaseUrl =
    info?.latest && (info.status === 'available' || info.status === 'unknown')
      ? info.latest.url
      : null;
  const nativeDisabledNote =
    native?.status === 'disabled' && info?.current.packaged ? native.message : null;
  return {
    versionLabel: currentVersionLabel(info, native),
    checkDisabled: loading || info?.status === 'disabled',
    checkIconClass: loading ? 'animate-spin motion-reduce:animate-none' : '',
    checkLabel: loading ? 'Checking…' : 'Check for updates',
    automaticAvailable,
    automaticChecked: automaticAvailable && automatic,
    automaticDescription: automaticUpdatesDescription(info, automatic, automaticAvailable),
    showStatus: Boolean(info?.status !== 'disabled' || error || loading || native?.enabled),
    statusMessage: updateStatusMessage(info, native, loading, error),
    checkedAt: info?.checkedAt ?? null,
    releaseUrl,
    nativeDisabledNote,
  };
};
