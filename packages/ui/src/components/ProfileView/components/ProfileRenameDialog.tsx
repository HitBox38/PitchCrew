import { useId, useState, type FormEvent } from 'react';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@pitchcrew/design-system/dialog';
import { Button } from '@pitchcrew/design-system/button';
import { stripSuffix } from '../helpers.ts';
import { ProfileNameField } from './ProfileNameField.tsx';

/** Renames a folder or note (showing a fixed `.md` suffix beside the field). */
export const ProfileRenameDialog = ({
  title,
  description,
  label,
  current,
  suffix = '',
  problem: check,
  submitLabel = 'Rename',
  hint,
  close,
  submit,
}: {
  title: string;
  description: string;
  label: string;
  current: string;
  suffix?: string;
  problem: (name: string) => string;
  submitLabel?: string;
  /** A line under the field about what the name becomes, such as the filename. */
  hint?: (name: string) => string;
  close: () => void;
  submit: (name: string) => Promise<unknown> | void;
}) => {
  const inputId = useId();
  const [name, setName] = useState(() => stripSuffix(current, suffix));
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const next = `${stripSuffix(name.trim(), suffix)}${suffix}`;
    if (next === current) return close();
    const issue = check(next);
    setProblem(issue);
    if (issue) return;
    setBusy(true);
    try {
      await submit(next);
    } finally {
      setBusy(false);
    }
  };
  const hintText = hint?.(name);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="modal profile-small-dialog">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form className="ui-field-group" onSubmit={(event) => void save(event)}>
          <label className="profile-dialog-field" htmlFor={inputId}>
            {label}
            <ProfileNameField
              id={inputId}
              value={name}
              onChange={setName}
              suffix={suffix}
              invalid={!!problem}
            />
          </label>
          {hintText ? (
            <p className="profile-dialog-note">
              Saved as <code>{hintText}</code>
            </p>
          ) : null}
          {problem ? (
            <p className="form-error" role="alert">
              {problem}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || !stripSuffix(name.trim(), suffix)}>
              {busy ? 'Saving…' : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};
