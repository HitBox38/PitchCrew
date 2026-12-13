// Modal backdrops can open before focus moves. A dormant Settings listbox or a
// non-modal crew pane must never consume another pane's keyboard shortcuts.
export const threadOverlayOpen = () =>
  !!document.querySelector('[data-slot="dialog-overlay"], [data-slot="sheet-overlay"]') ||
  [
    ...document.querySelectorAll(
      '[role="dialog"]:not(.tc-crew), [role="alertdialog"], [role="menu"], [role="listbox"]',
    ),
  ].some((element) => !element.closest('[hidden], [inert], [aria-hidden="true"]'));
