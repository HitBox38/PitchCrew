import { Bot, Hand } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { browserControlAction } from '../presentation.ts';
import type { BrowserControl, AgentBrowserProps } from '../types.ts';

const controlIcons = { bot: Bot, hand: Hand };

/**
 * The tray's one control action, shown only when it means something: Take control while the
 * agent works, Return to agent after an explicit takeover (or while a run waits on implicit
 * browsing), Recover control when it lapsed. Idle pages are already usable without one.
 */
export const BrowserControls = ({
  browserPanel,
  control,
  nudged = false,
  compact = false,
}: Pick<AgentBrowserProps, 'browserPanel' | 'thread'> & {
  control: BrowserControl;
  /** The user pressed the page while the agent works: point at Take control. */
  nudged?: boolean;
  /** Beside a waiting request's own decision buttons: icon only unless the panel is wide. */
  compact?: boolean;
}) => {
  const view = browserControlAction({
    session: browserPanel.session,
    roleName: browserPanel.role?.name,
    leaseId: control.leaseId,
    implicit: control.implicit,
    compact,
    nudged,
  });
  if (!view) return null;
  const Icon = controlIcons[view.icon];
  const trigger = view.action === 'release' ? control.release : control.take;
  return (
    <Button
      size="sm"
      data-compact={view.compactAttr}
      variant={view.variant}
      className="browser-handoff"
      data-nudged={view.nudgedAttr}
      aria-label={view.shown}
      title={view.title}
      disabled={control.working}
      onClick={() => void trigger()}
    >
      <Icon size={15} aria-hidden="true" />
      <span className="browser-handoff-label">{view.shown}</span>
    </Button>
  );
};
