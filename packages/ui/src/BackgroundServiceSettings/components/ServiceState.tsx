import type { BackgroundServiceInfo } from '@pitchcrew/core';
import {
  serviceBadges,
  serviceCanInstall,
  serviceMoveWarning,
  serviceNotes,
  serviceRunning,
} from '../helpers.ts';
import { ServiceCommands } from './ServiceCommands.tsx';
import { ServiceInstallButton } from './ServiceInstallButton.tsx';

export const ServiceState = ({
  info,
  installing,
  disabled,
  install,
}: {
  info: BackgroundServiceInfo;
  installing: boolean;
  disabled: boolean;
  install: () => Promise<void>;
}) => {
  const canInstall = serviceCanInstall(info);
  const running = serviceRunning(info);
  const moveWarning = serviceMoveWarning(info);
  return (
    <div className="settings-list">
      <div className="settings-list-row">
        <div className="settings-list-main">
          <span
            className="clay-bead"
            data-size="sm"
            data-tone={running ? 'moss' : undefined}
            data-empty={running ? undefined : ''}
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 basis-64">
            <div className="settings-list-title">
              {serviceBadges(info).map((badge, index) => (
                <span className={index ? 'ui-chip' : 'settings-status-label'} key={badge.label}>
                  {badge.label}
                </span>
              ))}
            </div>
            {serviceNotes(info).map((note) => (
              <p className="quiet" key={note}>
                {note}
              </p>
            ))}
            {moveWarning ? <p className="quiet mt-2">{moveWarning}</p> : null}
          </div>
          {canInstall ? (
            <ServiceInstallButton
              info={info}
              installing={installing}
              disabled={disabled}
              install={install}
            />
          ) : null}
        </div>
        {installing ? (
          <output className="quiet block">
            Preparing the production UI and installing the service. This may take a few minutes.
          </output>
        ) : null}
      </div>
      <ServiceCommands info={info} />
    </div>
  );
};
