import { BrowserReadTimeoutError, type BrowserRead } from './read-deadline.ts';
import { randomUUID } from 'node:crypto';
import type { ElementHandle, Page } from 'playwright';
import type { BrowserAction, BrowserElement } from '@pitchcrew/core';
import { credentialSelector, redactCredentials } from './credentials.ts';

const candidates = 'body,a,button,input,textarea,select,[role],[tabindex]';
const dispose = (handle: ElementHandle) => void handle.dispose().catch(() => {});
type Reference = {
  selector: string;
  frame?: string;
  handle: ElementHandle;
  tag: string;
  name: string;
};

export const browserReferences = () => {
  let entries = new Map<string, Reference>();
  const clear = () => {
    for (const entry of entries.values()) dispose(entry.handle);
    entries = new Map();
  };
  const capture = async (page: Page, read: BrowserRead): Promise<BrowserElement[] | undefined> => {
    const previous = entries;
    const generation = randomUUID();
    const result: BrowserElement[] = [];
    const next = new Map<string, Reference>();
    const held = new Set<ElementHandle>();
    let collecting = true;
    const acquire = <T extends ElementHandle | null>(operation: () => Promise<T>) =>
      read(async () => {
        const handle = await operation();
        if (handle) {
          if (collecting) held.add(handle);
          else dispose(handle);
        }
        return handle;
      });
    try {
      for (const frame of page.frames()) {
        if (frame !== page.mainFrame() && frame.parentFrame() !== page.mainFrame()) continue;
        let frameSelector: string | undefined;
        if (frame !== page.mainFrame()) {
          const element = await acquire(() => frame.frameElement());
          try {
            const index = await read(() =>
              element.evaluate((el) =>
                Array.from(document.querySelectorAll('iframe,frame')).indexOf(
                  el as HTMLIFrameElement,
                ),
              ),
            );
            frameSelector = `:nth-match(:is(iframe,frame), ${index + 1})`;
          } finally {
            held.delete(element);
            dispose(element);
          }
        }
        const secrets = await read(() =>
          frame
            .locator(credentialSelector)
            .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value)),
        );
        const count = Math.min(
          await read(() => frame.locator(candidates).count()),
          200 - result.length,
        );
        for (let index = 0; index < count; index++) {
          const selector = `:nth-match(:is(${candidates}), ${index + 1})`;
          const locator = frame.locator(selector);
          if (!(await read(() => locator.isVisible()))) continue;
          const handle = await acquire(() => locator.elementHandle());
          if (!handle) continue;
          const element = await read(() =>
            handle.evaluate((el) => ({
              tag: el.tagName.toLowerCase(),
              name: (
                el.getAttribute('aria-label') ||
                el.textContent ||
                el.getAttribute('name') ||
                ''
              )
                .trim()
                .slice(0, 120),
            })),
          );
          const ref = `ref:${generation}:${result.length + 1}`;
          const name = redactCredentials(element.name, secrets);
          next.set(ref, { selector, frame: frameSelector, handle, tag: element.tag, name });
          result.push({
            ref,
            ...element,
            name,
            ...(frameSelector ? { frame: frameSelector } : {}),
          });
        }
      }
      if (entries !== previous)
        throw new Error('The page changed during inspection. Inspect it again.');
      clear();
      entries = next;
      held.clear();
      return result;
    } catch (error) {
      if (error instanceof BrowserReadTimeoutError && entries === previous) return undefined;
      throw error;
    } finally {
      collecting = false;
      for (const handle of held) dispose(handle);
    }
  };
  const target = async (page: Page, value: string, frame?: string) => {
    if (!value.startsWith('ref:')) return { selector: value, frame };
    const entry = entries.get(value);
    if (!entry || (frame && frame !== entry.frame))
      throw new Error('This element reference expired. Inspect the page again.');
    try {
      const locator = entry.frame
        ? page.frameLocator(entry.frame).locator(entry.selector)
        : page.locator(entry.selector);
      if (
        !(await locator.evaluate((element, expected) => element === expected, entry.handle, {
          timeout: 1000,
        }))
      )
        throw new Error('changed');
    } catch {
      throw new Error('This element reference changed. Inspect the page again.');
    }
    return { selector: entry.selector, frame: entry.frame };
  };
  return {
    clear,
    capture,
    target,
    /**
     * The tag, redacted accessible name and box of the element an action targets, as it is now,
     * for the user's view of the request: a snapshot reference or the agent's own selector. Read
     * at request time, since the element may have been relabelled since inspection.
     */
    describe: async (page: Page, value: string, frameSelector?: string) => {
      const entry = value.startsWith('ref:') ? entries.get(value) : undefined;
      const frameName = entry ? entry.frame : frameSelector;
      try {
        const frame = frameName ? page.frameLocator(frameName) : page;
        const handle =
          entry?.handle ??
          (value.startsWith('ref:')
            ? null
            : await frame.locator(value).first().elementHandle({ timeout: 1000 }));
        if (!handle) return undefined;
        const secrets = await frame
          .locator(credentialSelector)
          .evaluateAll((fields) => fields.map((field) => (field as HTMLInputElement).value));
        const current = await handle.evaluate((node) => {
          const el = node as HTMLElement;
          const field = /^(input|textarea|select)$/i.test(el.tagName);
          const labelled = (el.getAttribute('aria-labelledby') ?? '')
            .split(/\s+/)
            .map((id) => (id ? (el.ownerDocument.getElementById(id)?.textContent ?? '') : ''))
            .join(' ');
          const labels =
            'labels' in el && (el as HTMLInputElement).labels
              ? [...(el as HTMLInputElement).labels!].map((label) => label.textContent).join(' ')
              : '';
          const name = [
            el.getAttribute('aria-label'),
            labelled,
            labels,
            // A field's text is its value or options, never its name.
            field ? '' : el.textContent,
            el.getAttribute('placeholder'),
            el.getAttribute('title'),
            el.getAttribute('alt'),
            el.getAttribute('name'),
          ].find((candidate) => candidate?.trim());
          return {
            tag: el.tagName.toLowerCase(),
            // A generous window: redaction runs before the short cut below, so a credential
            // crossing the 120-character boundary is removed whole rather than split.
            name: (name ?? '').slice(0, 4000),
          };
        });
        const name = redactCredentials(current.name, secrets)
          .replace(/\s+/g, ' ')
          .trim()
          .replace(/\s*[:：]$/, '')
          .slice(0, 120);
        const box = await handle.boundingBox().catch(() => null);
        if (!entry) await handle.dispose().catch(() => {});
        const bounds =
          box && box.width > 0 && box.height > 0
            ? {
                x: Math.round(box.x),
                y: Math.round(box.y),
                width: Math.round(box.width),
                height: Math.round(box.height),
              }
            : undefined;
        return name || bounds
          ? { tag: current.tag, name, ...(bounds ? { bounds } : {}) }
          : undefined;
      } catch {
        return undefined;
      }
    },
    resolve: async (page: Page, action: BrowserAction): Promise<BrowserAction> => {
      if (!('selector' in action)) return action;
      const resolved = await target(page, action.selector, action.frame);
      if (action.kind !== 'drag') return { ...action, ...resolved };
      const destination = await target(page, action.targetSelector, action.frame);
      if (resolved.frame !== destination.frame)
        throw new Error('Drag targets must be in the same frame.');
      return { ...action, ...resolved, targetSelector: destination.selector };
    },
  };
};
