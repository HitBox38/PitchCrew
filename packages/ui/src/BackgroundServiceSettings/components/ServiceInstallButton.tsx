import type { BackgroundServiceInfo } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import { Download, LoaderCircle } from 'lucide-react';
import { serviceInstallLabel } from '../helpers.ts';

export const ServiceInstallButton = ({
  info,
  installing,
  disabled,
  install,
}: {
  info: BackgroundServiceInfo;
  installing: boolean;
  disabled: boolean;
  install: () => Promise<void>;
}) => (
  <div className="settings-row-actions">
    <Button variant="outline" size="sm" disabled={disabled} onClick={install}>
      {installing ? (
        <LoaderCircle size={14} className="animate-spin motion-reduce:animate-none" />
      ) : (
        <Download size={14} />
      )}
      {serviceInstallLabel(info, installing)}
    </Button>
  </div>
);
