import type { ReactNode } from 'react';
import { LoaderCircle } from 'lucide-react';
import type { JobDock } from '../dock.ts';

const DockLineIndicator = ({
  spinning,
  tone,
  live,
}: {
  spinning?: boolean;
  tone?: JobDock['tone'];
  live?: boolean;
}) => {
  if (spinning) {
    return (
      <LoaderCircle size={14} className="spin motion-reduce:animate-none" aria-hidden="true" />
    );
  }
  if (!tone) return null;
  return (
    <span
      className="clay-bead"
      data-size="sm"
      data-tone={tone}
      data-live={live ? '' : undefined}
      aria-hidden="true"
    />
  );
};

const DockDetail = ({ dock }: { dock: JobDock }) => {
  if (dock.failure) {
    return (
      <p className="job-dock-detail" data-failure="" title={dock.detail ?? undefined}>
        <span className="clay-bead" data-size="sm" data-tone="rose" aria-hidden="true" />
        Last run: {dock.failure}
      </p>
    );
  }
  if (!dock.detail) return null;
  return (
    <p className="job-dock-detail" title={dock.detail}>
      {dock.detail}
    </p>
  );
};

/**
 * The job's Now dock: one sentence for whose move it is and the controls that act on it. Recessed
 * while an agent, the queue or the employer has the move; raised (ochre for a question or decision)
 * when it is the user's. A failed run stays visible as evidence beside the still-valid action.
 */
export const JobActionFooter = ({
  dock,
  spinning,
  panel,
  children,
}: {
  dock: JobDock;
  spinning?: boolean;
  /** Full-width content that opens above the sentence, such as a question's answer form. */
  panel?: ReactNode;
  children?: ReactNode;
}) => {
  const footerTone = dock.failure ? 'rose' : dock.tone;
  const beadTone = dock.tone ? footerTone : undefined;
  return (
    <footer
      className="detail-footer job-dock"
      data-material={dock.material}
      data-tone={footerTone}
      data-panel={panel ? '' : undefined}
      aria-label="Next step"
    >
      {panel}
      {/* Keyed by the sentence so each new step settles in with the shared clay motion. */}
      <div className="job-dock-text" key={dock.line}>
        {dock.line ? (
          <output className="job-dock-line">
            <DockLineIndicator spinning={spinning} tone={beadTone} live={dock.live} />
            <span className="job-dock-sentence">{dock.line}</span>
          </output>
        ) : null}
        <DockDetail dock={dock} />
      </div>
      {children ? <div className="job-dock-actions">{children}</div> : null}
    </footer>
  );
};
