import { useRef, useState } from 'react';

type AddressEdit = {
  leaseId: string | undefined;
  contextId: string | undefined;
  draft: string;
  focused: boolean;
  edited: boolean;
};

/** Navigation updates the location bar without overwriting a human's focused draft. */
export const useBrowserAddress = (
  address: string,
  leaseId: string | undefined,
  contextId?: string,
) => {
  const input = useRef<HTMLInputElement>(null);
  const [edit, setEdit] = useState<AddressEdit | null>(null);
  const sameLease = edit !== null && edit.leaseId === leaseId;
  // Initial native metadata may arrive after typing, including while Go blurs the field.
  const sameContext =
    sameLease &&
    (edit.contextId === contextId ||
      (edit.contextId === undefined && contextId !== undefined && edit.edited));
  const draft = sameContext ? edit.draft : address;
  const focused = sameLease ? edit.focused : false;
  return {
    input,
    draft,
    value: focused ? draft : address,
    setDraft: (value: string) =>
      setEdit((current) => ({
        leaseId,
        contextId,
        draft: value,
        focused: current && current.leaseId === leaseId ? current.focused : false,
        edited: true,
      })),
    focus: () => {
      setEdit({ leaseId, contextId, draft: address, focused: true, edited: false });
      queueMicrotask(() => input.current?.select());
    },
    blur: () =>
      setEdit((current) =>
        current && current.leaseId === leaseId ? { ...current, focused: false } : null,
      ),
    reset: () => {
      setEdit(null);
      input.current?.blur();
    },
  };
};
