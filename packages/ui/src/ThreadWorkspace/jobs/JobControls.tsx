import { useSidebar } from '@pitchcrew/design-system/sidebar';
import { PanelBottom, PanelRight, SquareMenu } from 'lucide-react';
import { modKey } from '@/shortcuts.ts';
import { ThreadIcon } from '../ThreadIcon.tsx';
import { useThreadFrame } from '../context.ts';

export const JobControls = () => {
  const { isMobile } = useSidebar();
  const {
    card,
    closeJob,
    showDetails,
    setDetails,
    app,
    section,
    inspect,
    queue,
    toggleQueue,
    draft,
    browser,
  } = useThreadFrame();
  if (!card && app.view !== 'chat' && !draft) return null;
  return (
    <>
      {card && !isMobile ? (
        <ThreadIcon
          icon={SquareMenu}
          label="Thread details"
          active={showDetails && !section && !browser}
          disabled={!!section || !!browser}
          hint={section ? 'Close Job tools first' : browser ? 'Close the browser first' : undefined}
          onClick={() => setDetails(!showDetails)}
        />
      ) : null}
      {(!isMobile || !card) && (
        <ThreadIcon
          icon={PanelBottom}
          label="Queue drawer"
          hint={modKey + 'J'}
          active={queue}
          onClick={toggleQueue}
        />
      )}
      {card && (
        <ThreadIcon
          icon={PanelRight}
          label="Job tools"
          active={!!section}
          onClick={() => {
            if (!section) inspect('job');
            else if (closeJob.current) closeJob.current.click();
            else inspect(null);
          }}
        />
      )}
    </>
  );
};
