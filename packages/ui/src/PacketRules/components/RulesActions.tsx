import { Button } from '@pitchcrew/design-system/button';
import { rulesActionsStatus } from '../helpers.ts';
import type { PacketRulesController } from '../hooks/usePacketRules.ts';

export const RulesActions = ({ controller }: { controller: PacketRulesController }) => {
  const { note, hasProblem } = rulesActionsStatus({
    checking: controller.checking,
    problems: controller.issues.length,
    dirty: controller.dirty,
    hasError: Boolean(controller.state.error),
    ruleCount: controller.rules.length,
  });
  return (
    <div className="packet-rules-actions ui-footer-bar">
      <output
        className="ui-footer-note"
        data-problem={hasProblem ? '' : undefined}
        aria-live="polite"
      >
        {note}
      </output>
      <div className="packet-rules-action-buttons">
        {controller.dirty ? (
          <Button variant="ghost" onClick={controller.discard}>
            Discard changes
          </Button>
        ) : null}
        <Button type="submit" disabled={!controller.canSave}>
          {controller.working ? 'Saving…' : 'Save rules'}
        </Button>
      </div>
    </div>
  );
};
