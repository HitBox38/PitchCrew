import { useState } from 'react';
import type { WritingPreference } from '@pitchcrew/core';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges.ts';
import { DiscardChanges } from '@/components/DiscardChanges/index.tsx';
import { Sheet, SheetContent } from '@pitchcrew/design-system/sheet';
import { SheetHeading } from '@/components/SheetHeading/index.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { Textarea } from '@pitchcrew/design-system/textarea';
import { FormSelect } from '@/FormSelect/index.tsx';
import { writingScopes } from '@/lib/application-quality.ts';

export const PreferenceEditor = ({
  preference,
  revision,
  change,
  close,
  working,
}: {
  preference: WritingPreference | null;
  revision: number;
  change: (data: Record<string, unknown>) => Promise<unknown>;
  close: () => void;
  working: boolean;
}) => {
  const [text, setText] = useState(preference?.text ?? '');
  const [scope, setScope] = useState<WritingPreference['scope']>(preference?.scope ?? 'all');
  // react-doctor-disable-next-line react-doctor/no-derived-useState -- Keep the opening revision for conflict detection when saving this draft.
  const [baseRevision] = useState(revision);
  const guard = useUnsavedChanges(
    text !== (preference?.text ?? '') || scope !== (preference?.scope ?? 'all'),
  );
  const requestClose = () => guard.requestLeave(close);
  return (
    <>
      <Sheet
        open
        onOpenChange={(open) => {
          if (!open && !working) requestClose();
        }}
      >
        <SheetContent className="role-settings-panel" showCloseButton={false}>
          <form
            className="form flex h-full flex-col gap-4 p-5"
            onSubmit={(event) => {
              event.preventDefault();
              void change({
                action: 'preference',
                revision: baseRevision,
                id: preference?.id,
                text,
                scope,
              })
                .then(close)
                .catch(() => {});
            }}
          >
            <SheetHeading
              title={preference ? 'Edit writing preference' : 'Add writing preference'}
              onClose={requestClose}
            />
            <div className="field">
              <label htmlFor="writing-preference-text">Preference</label>
              <Textarea
                id="writing-preference-text"
                rows={5}
                maxLength={1000}
                value={text}
                onChange={(e) => setText(e.target.value)}
                required
              />
            </div>
            <FormSelect
              label="Applies to"
              value={scope}
              onValueChange={(value) => setScope(value as WritingPreference['scope'])}
              options={Object.entries(writingScopes).map(([value, label]) => ({ value, label }))}
            />
            <div className="mt-auto flex justify-end gap-2">
              <Button variant="ghost" disabled={working} onClick={requestClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={working || !text.trim()}>
                Save preference
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
      <DiscardChanges guard={guard} />
    </>
  );
};
