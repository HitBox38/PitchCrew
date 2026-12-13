import { Button } from '@pitchcrew/design-system/button';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogDescription,
} from '@pitchcrew/design-system/dialog';
import { useAddOpportunity } from '@/components/AddOpportunity/hooks/useAddOpportunity.ts';
import { OpportunityFields } from '@/components/AddOpportunity/components/OpportunityFields.tsx';
import { DiscardChanges } from '@/components/DiscardChanges/index.tsx';
import type { Card } from '@pitchcrew/core';
import { useThreadFrame } from '../context.ts';
import { ActionRefreshError } from '@/WorkspaceStore/action-errors.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import type { Action } from '@/WorkspaceStore/types.ts';

// Keep compact snapshots free of posting text and captured HTML. A newer read always wins.
const showReceipt = (card: Card) =>
  useWorkspaceStore.setState((state) => {
    const { data } = state;
    if (!data || data.cards.some((item) => item.id === card.id)) return state;
    const { sourceHtml: _html, ...fields } = card;
    const added = data.workspace ? { ...fields, description: '' } : card;
    return { data: { ...data, cards: [...data.cards, added] } };
  });

export const JobEditor = ({
  card,
  saveBlocker,
  onClose,
}: {
  card?: Card;
  saveBlocker?: string;
  onClose: () => void;
}) => {
  const { app } = useThreadFrame();
  const action: Action = async (...args) => {
    const creating =
      (args[1] ?? 'POST') === 'POST' && (args[0] === '/cards' || args[0] === '/tracking/external');
    if (!creating) return app.action(...args);
    let result: Card;
    try {
      result = (await app.action(...args)) as Card;
    } catch (error) {
      if (!(error instanceof ActionRefreshError)) throw error;
      result = error.result as Card;
      if (result?.id) showReceipt(result);
      app.setToast('Job saved. Reconnect to refresh the workspace.', 'error');
    }
    if (result?.id) void app.navigate({ to: '/', search: { job: result.id } });
    return result;
  };
  const model = useAddOpportunity({
    card,
    data: app.data,
    action,
    working: app.working,
    saveBlocker,
    onClose,
    onRouteDiscard: onClose,
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) model.onClose();
      }}
    >
      <DialogContent className="tw-editor" showCloseButton={false}>
        <DialogTitle>
          {card ? 'Edit job' : model.external ? 'Register application' : 'Add job'}
        </DialogTitle>
        <DialogDescription className="sr-only">Posting details and source</DialogDescription>
        <form
          className="form add-job-form"
          onChange={model.markDirty}
          onSubmit={(event) => void model.submit(event)}
        >
          <OpportunityFields {...model} />
          <footer>
            {model.external && <span>Only records your submission.</span>}
            <Button type="button" variant="ghost" disabled={model.working} onClick={model.onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={model.working || model.lookup.pending || !!saveBlocker}>
              {card ? 'Save changes' : model.external ? 'Register application' : 'Add job'}
            </Button>
          </footer>
        </form>
        <DiscardChanges guard={model.guard} />
      </DialogContent>
    </Dialog>
  );
};
