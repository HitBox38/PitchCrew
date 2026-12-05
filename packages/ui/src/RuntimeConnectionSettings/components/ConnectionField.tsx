import type { RuntimeConnectionFieldState } from '@pitchcrew/core';
import { useId } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { ConnectionValue } from './ConnectionValue.tsx';
import {
  connectionDraftNotice,
  connectionFieldActions,
  connectionFieldDescription,
  connectionInputValue,
} from '../helpers.ts';

export const ConnectionField = ({
  field,
  draft,
  changed,
  incomplete,
  working,
  change,
  typeValue,
  undo,
}: {
  field: RuntimeConnectionFieldState;
  draft: string | null | undefined;
  changed: boolean;
  incomplete: boolean;
  working: boolean;
  change: (value: string | null) => void;
  typeValue: (value: string) => void;
  undo: () => void;
}) => {
  const descriptionId = useId();
  const value = connectionInputValue(field, draft, changed);
  const notice = connectionDraftNotice(draft, changed, incomplete);
  const { canUseDaemon, canDisable } = connectionFieldActions(field, changed);
  return (
    <fieldset
      className="settings-stack runtime-connection-field"
      aria-label={field.label}
      aria-describedby={descriptionId}
    >
      <div>
        <strong>{field.name}</strong>
        <p id={descriptionId} className="quiet">
          <span className="sr-only">{field.name}: </span>
          {connectionFieldDescription(field)}
        </p>
      </div>
      <ConnectionValue
        key={field.name}
        field={field}
        working={working}
        value={value}
        change={typeValue}
        describedBy={descriptionId}
      />
      {notice ? <p className="quiet">{notice}</p> : null}
      <div className="settings-row-actions">
        {canUseDaemon ? (
          <Button variant="outline" size="sm" disabled={working} onClick={() => change(null)}>
            Use daemon value
          </Button>
        ) : null}
        {canDisable ? (
          <Button variant="ghost" size="sm" disabled={working} onClick={() => change('')}>
            Disable for this runtime
          </Button>
        ) : null}
        {changed ? (
          <Button variant="ghost" size="sm" disabled={working} onClick={undo}>
            Undo this change
          </Button>
        ) : null}
      </div>
    </fieldset>
  );
};
