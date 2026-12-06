import type { ExternalMcpInfo } from '@pitchcrew/core';
import { ConnectApp } from './ConnectApp.tsx';
import { ExternalAccess } from './ExternalAccess.tsx';
import { VerifyConnection } from './VerifyConnection.tsx';

export const ExternalMcpSteps = ({
  info,
  busy,
  saved,
  configure,
  refresh,
}: {
  info: ExternalMcpInfo;
  busy: boolean;
  saved: string;
  configure: (enabled: boolean, write: boolean) => Promise<void>;
  refresh: () => void;
}) => (
  <>
    <p className="quiet">
      These permissions apply to local stdio MCP apps. Connect Grok Bot and other remote apps in the
      section below, with separate permissions for each app.
    </p>
    <ol className="external-mcp-steps">
      <li>
        <h4>Choose access</h4>
        <div className="external-mcp-step-body">
          <p className="quiet">
            All configured local apps share this access. Changing either switch requires every local
            app to reconnect.
          </p>
          <ExternalAccess info={info} busy={busy} configure={configure} />
          {saved ? <output className="quiet">{saved}</output> : null}
        </div>
      </li>
      <li>
        <h4>Connect your app</h4>
        <ConnectApp info={info} />
      </li>
      <li>
        <h4>Verify a request</h4>
        <VerifyConnection info={info} busy={busy} refresh={refresh} />
      </li>
    </ol>
  </>
);
