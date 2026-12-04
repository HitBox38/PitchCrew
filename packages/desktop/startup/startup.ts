import type { DesktopBootBridge, DesktopBootPhase } from '@pitchcrew/core/desktop-startup';
import { phaseLabel, phaseState, phaseStatus } from './phases.ts';

const element = (id: string) => document.getElementById(id)!;
const steps = element('steps');
const status = element('status');
const progress = element('progress');
const bar = element('progress-bar');
const elapsed = element('elapsed');
const error = element('error');
// Milliseconds since the app launched, measured on main's clock and carried forward locally.
let launchOffset: number | undefined;

const tick = () => {
  if (launchOffset === undefined) return;
  elapsed.hidden = false;
  elapsed.textContent = `${Math.floor((performance.now() + launchOffset) / 1000)} s`;
};

const render = (phases: DesktopBootPhase[]) => {
  const current = phases.at(-1);
  if (!current) return;
  launchOffset = current.elapsedMs - performance.now();
  steps.replaceChildren(
    ...phases.map((phase, index) => {
      const item = document.createElement('li');
      item.dataset.state = phaseState(phases, index);
      if (index === phases.length - 1) item.setAttribute('aria-current', 'step');
      item.textContent = phaseLabel(phase);
      return item;
    }),
  );
  // Rewriting the live region only on change keeps progress updates from being re-announced.
  const line = phaseStatus(current);
  if (status.textContent !== line) status.textContent = line;
  progress.hidden = current.progress === undefined || !!current.error;
  bar.style.width = `${Math.round(Math.min(1, Math.max(0, current.progress ?? 0)) * 100)}%`;
  error.hidden = !current.error;
  error.textContent = current.error ?? '';
  tick();
};

(window as Window & { pitchcrewBoot?: DesktopBootBridge }).pitchcrewBoot?.subscribe(render);
setInterval(tick, 250);
