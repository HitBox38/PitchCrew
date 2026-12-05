import { Button } from '@pitchcrew/design-system/button';
import type { ConnectedAccountsProps } from '@/ConnectorSettings/types.ts';
import type { ConnectorStatus } from '@pitchcrew/core';
import { Unplug } from 'lucide-react';

type Props = Pick<ConnectedAccountsProps, 'working' | 'action' | 'open'> & {
  connector: ConnectorStatus;
};

export const AccountActions = ({ connector, working, action, open }: Props) => {
  if (connector.connected || connector.pending)
    return (
      <div className="settings-row-actions">
        <Button
          variant="outline"
          size="sm"
          disabled={working}
          onClick={() =>
            void action(
              `/connectors/${connector.id}/disconnect`,
              'POST',
              {},
              'Account disconnected',
            ).catch(() => {})
          }
        >
          <Unplug size={14} aria-hidden="true" />{' '}
          {connector.pending ? 'Cancel sign-in' : 'Disconnect'}
        </Button>
      </div>
    );
  return (
    <div className="settings-row-actions">
      <Button
        variant="outline"
        size="sm"
        disabled={working}
        onClick={() => void open(connector.id)}
      >
        {connector.id === 'google' ? 'Connect Google' : 'Connect GitHub'}
      </Button>
      {connector.id === 'google' ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={working}
          onClick={() => void open('google', true)}
        >
          Advanced setup
        </Button>
      ) : null}
    </div>
  );
};
