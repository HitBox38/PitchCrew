import { createContext } from 'react';

export type HeaderTargets = {
  fact: HTMLSpanElement | null;
  segment: HTMLDivElement | null;
  actions: HTMLDivElement | null;
  /** The page's one glaze action, at the end of the title row. */
  primary: HTMLDivElement | null;
  /** The same action's place in the phone top bar. */
  mobilePrimary: HTMLDivElement | null;
  /** Replaces the page name in the phone top bar, e.g. the open conversation's title. */
  mobileTitle?: HTMLDivElement | null;
  /** Chat and Profile draw their own header, so on wider screens the primary stays in place. */
  dedicated: boolean;
};

export const HeaderSlots = createContext<HeaderTargets>({
  fact: null,
  segment: null,
  actions: null,
  primary: null,
  mobilePrimary: null,
  dedicated: false,
});
