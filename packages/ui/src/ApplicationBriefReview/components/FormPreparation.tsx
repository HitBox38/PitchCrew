import { Button } from '@pitchcrew/design-system/button';
import { Checkbox } from '@pitchcrew/design-system/checkbox';
import { FormRequirements } from './FormRequirements.tsx';
import { FormInspect, InspectAgain } from './FormInspect.tsx';
import { formPreparationState } from '../brief-state.ts';
import type { useApplicationBrief } from '../hooks/useApplicationBrief.ts';
import type { Card } from '@pitchcrew/core';

export const FormPreparation = ({
  model,
  card,
  onEditJob,
}: {
  model: ReturnType<typeof useApplicationBrief>;
  card: Card;
  onEditJob?: () => void;
}) => {
  const view = formPreparationState({
    card,
    draftForm: model.draft.form,
    loadedForm: model.loaded?.form,
    editing: model.editing,
    hasEditJob: Boolean(onEditJob),
  });
  return (
    <section className="grid gap-3" aria-label="Application form inspection">
      <div className="-my-1 flex min-h-8 items-center justify-between gap-2">
        <h4 className="form-preparation-heading">Application form</h4>
        {view.showInspectAgain ? <InspectAgain model={model} /> : null}
        {/* Without a link there is nothing to inspect; adding one is the job's own edit. */}
        {view.showAddLink ? (
          <Button variant="ghost" size="sm" onClick={onEditJob}>
            Add application link
          </Button>
        ) : null}
      </div>
      {view.showEmptyFailure ? (
        <p className="quiet">Form inspection failed. The browser found no application fields.</p>
      ) : null}
      {/* Without a link nothing can be inspected, so only the add-a-link line applies. */}
      {view.showRequirements ? (
        <FormRequirements
          form={model.summary.form}
          checkedAt={view.latest?.createdAt}
          selectors={view.selectors}
          reviewing={model.editing}
        />
      ) : null}
      {view.showInspect ? <FormInspect model={model} /> : null}
      {view.showAddLinkNote ? (
        <p className="quiet">Add an application link to inspect its fields and files.</p>
      ) : null}
      {view.showManualChoice ? (
        // `.form label` stacks children; `checkbox-label` keeps the box beside its wrapping text.
        <label className="checkbox-label min-h-8 items-start py-1 pointer-coarse:min-h-11">
          <Checkbox
            className="mt-0.5 shrink-0"
            checked={view.manualChecked}
            disabled={model.disabled}
            onCheckedChange={(checked) =>
              model.setDraft({ ...model.draft, form: checked ? { status: 'manual' } : undefined })
            }
          />
          <span className="min-w-0">
            I’ll check the form’s required fields and files myself. Continue with an uninspected
            packet.
          </span>
        </label>
      ) : null}
      {view.showManualNote ? (
        <p className="quiet">
          You chose to check the form yourself; packet review does not establish form readiness.
        </p>
      ) : null}
    </section>
  );
};
