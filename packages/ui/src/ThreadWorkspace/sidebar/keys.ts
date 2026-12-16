// Every stop in the list, in the order it reads: shelf titles, rows, job threads and pagers.
const stops = '.tw-shelf-title:not(:disabled), .tw-link, a.tw-child, .tw-settled, .tw-more-rows';
const shown = (root: ParentNode) =>
  Array.from(root.querySelectorAll<HTMLElement>(stops)).filter((stop) => stop.offsetWidth > 0);
const list = () => document.querySelector<HTMLElement>('.tw-side:not([inert]) .tw-list');
const go = (stop?: HTMLElement | null) => {
  if (!stop) return;
  stop.focus();
  stop.scrollIntoView?.({ block: 'nearest' });
};

/**
 * Move focus into the list: to its first row, or to the open thread. A new thread is not a link
 * yet, so its job stands in for it. With nothing to browse, focus stays in the sidebar.
 */
export const focusList = (where: 'first' | 'current') => {
  const root = list();
  const all = root ? shown(root) : [];
  const stop =
    where === 'current'
      ? (all.find((item) => item.matches('[aria-current="page"]')) ??
        all.find((item) => item.matches('.tw-row[data-current] .tw-link')) ??
        all[0])
      : (all.find((item) => !item.matches('.tw-shelf-title')) ?? all[0]);
  const target =
    stop ??
    (root ? document.getElementById('tw-search') : null) ??
    document.querySelector<HTMLElement>('.tw-side:not([inert]) button[aria-label="Hide sidebar"]');
  go(target);
  return !!target;
};

/**
 * Tree-style browsing that keeps semantic links: Up and Down move focus without opening,
 * Right expands then enters a job, Left steps out then folds, Home and End jump to the ends.
 * Enter keeps the link's own behavior. Modified keys stay with the workspace shortcuts.
 */
export const listKeys = (event: KeyboardEvent, root: HTMLElement) => {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  if (event.defaultPrevented || event.isComposing) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !root.contains(target)) return;
  // Menu buttons keep their own arrow keys.
  if (target.closest('[aria-haspopup]')) return;
  const all = shown(root);
  const stop = target.matches(stops)
    ? target
    : target
        .closest('.tw-row, .tw-child-row, .tw-project-heading')
        ?.querySelector<HTMLElement>(stops);
  if (!stop) return;
  const at = all.indexOf(stop);
  const project = stop.closest('.tw-project');
  const fold = project?.querySelector<HTMLButtonElement>(':scope > .tw-project-heading > .tw-fold');
  const expanded = (control?: Element | null) => control?.getAttribute('aria-expanded') === 'true';
  const heading = stop.matches('.tw-link');
  if (event.key === 'ArrowDown') go(all[at + 1]);
  else if (event.key === 'ArrowUp') go(at > 0 ? all[at - 1] : document.getElementById('tw-search'));
  else if (event.key === 'Home') go(all[0]);
  else if (event.key === 'End') go(all.at(-1));
  else if (event.key === 'ArrowRight') {
    const toggle = heading ? fold : stop.matches('.tw-shelf-title, .tw-settled') ? stop : null;
    if (!toggle) return;
    if (!expanded(toggle)) toggle.click();
    else if (heading)
      go(project?.querySelector<HTMLElement>('.tw-children :is(a.tw-child, .tw-settled)'));
    else go(all[at + 1]);
  } else if (event.key === 'ArrowLeft') {
    if (stop.matches('.tw-settled') && expanded(stop)) stop.click();
    else if (stop.matches('a.tw-child, .tw-settled'))
      go(project?.querySelector<HTMLElement>('.tw-project-heading .tw-link'));
    else if (heading && expanded(fold)) fold?.click();
    else if (stop.matches('.tw-shelf-title') && expanded(stop)) stop.click();
    else if (heading)
      go(stop.closest('.tw-shelf')?.querySelector<HTMLElement>('.tw-shelf-title:not(:disabled)'));
    else return;
  } else return;
  event.preventDefault();
};

/**
 * Alt+Up and Alt+Down open the previous or next thread. A folded job, a new thread that is not
 * yet a link, or an open thread hidden by a fold or a search still has a place in the list: the
 * draft, or else its job's heading. Stepping goes on from there instead of jumping to an end.
 */
export const stepThread = (up: boolean) => {
  const links = Array.from(
    document.querySelectorAll<HTMLAnchorElement>('.tw-side:not([inert]) :is(.tw-link, a.tw-child)'),
  ).filter(
    (link) =>
      link.offsetWidth &&
      !link.closest('.tw-project-heading:has([aria-expanded="true"]):has(+ .tw-children a)'),
  );
  if (!links.length) return false;
  const index = links.findIndex(
    (link) => link.getAttribute('aria-current') === 'page' || link.closest('.tw-row[data-current]'),
  );
  let next: HTMLAnchorElement | undefined;
  if (index >= 0) next = links[(index + (up ? -1 : 1) + links.length) % links.length];
  else {
    const side = '.tw-side:not([inert]) ';
    const anchor =
      document.querySelector(side + '.tw-children > [aria-current]') ??
      document.querySelector(side + '.tw-row[data-current]');
    const following = Node.DOCUMENT_POSITION_FOLLOWING;
    const after = anchor
      ? links.findIndex((link) => anchor.compareDocumentPosition(link) & following)
      : -1;
    // With nothing after the place, or no place at all, Down wraps to the top and Up takes the end.
    const base = after < 0 ? links.length : after;
    next = links[up ? (base - 1 + links.length) % links.length : base % links.length];
  }
  next?.click();
  next?.focus();
  return true;
};
