import { Button } from '@pitchcrew/design-system/button';
import type { StyleDialogModel } from './useStyleDialog.ts';

export const StyleDialogActions = ({ model }: { model: StyleDialogModel }) => (
  <div className="flex flex-wrap items-center gap-2">
    <Button onClick={model.save} disabled={!model.canSave} aria-busy={model.saving}>
      Use for this job
    </Button>
    {model.content === 'sample' ? (
      <Button
        variant="outline"
        disabled={!model.hasDraft || model.loading}
        onClick={() => model.setContent('draft')}
      >
        Preview with my draft
      </Button>
    ) : (
      <Button variant="outline" onClick={() => model.setContent('sample')}>
        Compare on sample
      </Button>
    )}
    {model.compact ? (
      <Button variant="ghost" onClick={model.compact}>
        Try compact style
      </Button>
    ) : null}
    {model.shorten ? (
      <Button variant="ghost" onClick={model.shorten}>
        Ask Writer to shorten
      </Button>
    ) : null}
    {model.word ? (
      <Button variant="outline" onClick={model.word}>
        Choose Word for export
      </Button>
    ) : null}
  </div>
);
