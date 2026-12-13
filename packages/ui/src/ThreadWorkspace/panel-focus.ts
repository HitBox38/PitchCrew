import { focusAfterReveal, questionReturnFocus } from '@/UserQuestions/focus.ts';

// A covering inspector makes its own opener invisible until after unmount.
// On mobile the drawer opens from the conversation menu instead of a toggle.
export const returnToPanelControl = (label: 'Job tools' | 'Queue drawer') => {
  const href = window.location.href;
  focusAfterReveal(() => {
    if (window.location.href !== href) return null;
    const control = document.querySelector<HTMLButtonElement>(
      `.tw-bar button[aria-label="${label}"]`,
    );
    return control?.getClientRects().length
      ? control
      : (questionReturnFocus() ?? document.getElementById('main'));
  });
};
