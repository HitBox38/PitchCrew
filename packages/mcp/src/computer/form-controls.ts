import type { FormControl } from '@pitchcrew/core';

/** Serialized into each inspected frame; no page handlers or validation methods are invoked. */
export const readFormControls = ({
  credentials,
  controlOffset,
}: {
  credentials: string;
  controlOffset: number;
}) => {
  const native = 'input,textarea,select';
  const custom = '[role="radio"],[role="checkbox"],button[aria-pressed]';
  const groupSelector = 'fieldset,[role="group"],[role="radiogroup"]';
  const choices = `input[type="radio"],input[type="checkbox"],${custom}`;
  const entrySelector = '[data-field-path][data-field-entry-id]';
  const otherFields = `:is(${native},button):not(:is(${choices},input[type="hidden"]))`;
  const choiceGroups = new WeakMap<Element, boolean>();
  const isChoiceGroup = (group: Element) => {
    const cached = choiceGroups.get(group);
    if (cached !== undefined) return cached;
    // A mixed section or a section containing its own groups does not name one choice field.
    const choiceOnly = !group.querySelector(`${otherFields},${groupSelector}`);
    choiceGroups.set(group, choiceOnly);
    return choiceOnly;
  };
  const secrets = Array.from(document.querySelectorAll<HTMLInputElement>(credentials))
    .map((field) => field.value)
    .filter(Boolean);
  const redact = (text: string) =>
    secrets.reduce((value, secret) => value.split(secret).join('[hidden]'), text);
  const text = (value: string) => redact(value).trim().slice(0, 500);
  const content = (element: Element | null) => {
    if (!element) return '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest(native)) parts.push(node.textContent ?? '');
    }
    return parts.join('');
  };
  const name = (element: Element) => {
    const labelledBy = element
      .getAttribute('aria-labelledby')
      ?.trim()
      .split(/\s+/)
      .slice(0, 10)
      .map((id) => content(document.getElementById(id)))
      .join(' ')
      .trim();
    return labelledBy || element.getAttribute('aria-label')?.trim() || '';
  };
  // A label's for= can point at a combobox wrapper, which is not a labelable input.
  const associatedLabel = (element: Element) => {
    const id = element.id;
    if (!id) return '';
    return Array.from(document.querySelectorAll('label'))
      .filter((label) => label.htmlFor === id)
      .map((label) => content(label).trim())
      .filter(Boolean)
      .join(' ');
  };
  const shown = (node: Element) =>
    node.getClientRects().length > 0 && getComputedStyle(node).visibility !== 'hidden';
  // The first shown control carries the entry question. Later split inputs keep their own names.
  const firstShownNative = (entry: Element) =>
    Array.from(entry.querySelectorAll('input,textarea,select')).find(
      (candidate) =>
        !(candidate instanceof HTMLInputElement && candidate.type === 'hidden') && shown(candidate),
    );
  const ashbyQuestion = (entry: Element | null) => {
    // Ashby labels the field path, which can differ from the option IDs or be absent as an ID.
    const path = entry?.getAttribute('data-field-path');
    if (!entry || !path) return '';
    const label = entry.querySelector(`label[for="${CSS.escape(path)}"]`);
    return label?.closest(entrySelector) === entry ? text(content(label)) : '';
  };
  const attribute = (
    element: Element,
    key: string,
  ): NonNullable<FormControl['constraints']>['min'] => {
    const value = element.getAttribute(key);
    if (value === null) return { status: 'absent' };
    if (value.length > 200 || secrets.some((secret) => value.includes(secret)))
      return { status: 'unavailable' };
    return { status: 'declared', value };
  };
  const choiceState = (value: string | null, mixed = true) =>
    value === 'true'
      ? true
      : value === 'false'
        ? false
        : mixed && value === 'mixed'
          ? 'mixed'
          : undefined;
  const groups: {
    entry: Element | null;
    parent: Element | null;
    radioName: string;
    form: HTMLFormElement | null;
  }[] = [];
  const choiceGroupId = (entry: Element | null, parent: Element | null, element: Element) => {
    const radioName =
      element instanceof HTMLInputElement && element.type === 'radio' ? element.name : '';
    if (!entry && !parent && !radioName) return undefined;
    const form = 'form' in element ? (element as HTMLInputElement).form : element.closest('form');
    const index = groups.findIndex(
      (group) =>
        group.entry === entry &&
        group.parent === parent &&
        group.radioName === radioName &&
        group.form === form,
    );
    if (index >= 0) return controlOffset + index;
    const id = controlOffset + groups.length;
    groups.push({ entry, parent, radioName, form });
    return id;
  };
  const entries = [native, custom].flatMap((selector) =>
    Array.from(document.querySelectorAll(selector))
      .map((element, index) => ({
        element,
        selector: `:nth-match(:is(${selector}), ${index + 1})`,
      }))
      .filter(({ element }) => selector === native || !element.matches(native)),
  );
  const controls: FormControl[] = entries.slice(0, 100).map(({ element, selector }) => {
    const field = element as HTMLInputElement;
    const role = element.getAttribute('role');
    const type =
      role === 'radio' || role === 'checkbox'
        ? role
        : element.matches('button[aria-pressed]')
          ? 'toggle'
          : field.type || element.tagName.toLowerCase();
    const parent = element.parentElement?.closest(groupSelector);
    const groupRole =
      parent?.getAttribute('role') ?? (parent?.tagName === 'FIELDSET' ? 'fieldset' : undefined);
    const group: FormControl['group'] =
      parent && (groupRole === 'fieldset' || groupRole === 'group' || groupRole === 'radiogroup')
        ? {
            role: groupRole,
            label: text(
              name(parent) ||
                (groupRole === 'fieldset' ? content(parent.querySelector(':scope > legend')) : ''),
            ),
            required:
              groupRole === 'radiogroup' &&
              ['true', 'false'].includes(parent.getAttribute('aria-required') ?? '')
                ? parent.getAttribute('aria-required') === 'true'
                : null,
          }
        : undefined;
    const entry = element.closest(entrySelector);
    const entryLabel = ashbyQuestion(entry);
    const choice = type === 'radio' || type === 'checkbox' || type === 'toggle';
    const choiceParent =
      choice && parent && (group?.role === 'radiogroup' || (group?.label && isChoiceGroup(parent)))
        ? parent
        : null;
    const question = choice ? entryLabel || (choiceParent && group?.label) : '';
    const choiceGroup = choice
      ? choiceGroupId(entryLabel ? entry : null, choiceParent, element)
      : undefined;
    const controlName =
      name(element) ||
      Array.from(field.labels ?? [], (label) => content(label).trim())
        .filter(Boolean)
        .join(' ') ||
      (element.matches(custom) ? content(element).trim() : '') ||
      element.getAttribute('title')?.trim() ||
      '';
    const ancestor = element.parentElement?.closest(`[role="combobox"],${entrySelector}`);
    const combo = ancestor?.getAttribute('role') === 'combobox' ? ancestor : null;
    const questionLabel = entry && firstShownNative(entry) === element ? entryLabel : '';
    const inheritedLabel = !controlName.trim()
      ? (combo && combo !== element ? name(combo) || associatedLabel(combo) : '') || questionLabel
      : '';
    const label = question || text(controlName.trim() || inheritedLabel || field.name || '');
    const nativeRequired =
      !!field.required ||
      element.getAttribute('aria-required') === 'true' ||
      ((role === 'radio' || field.type === 'radio') && group?.required === true);
    const option = question ? text(controlName || '') : '';
    const options = element instanceof HTMLSelectElement ? Array.from(element.options) : undefined;
    return {
      selector,
      label,
      type,
      ...(choiceGroup === undefined ? {} : { choiceGroup }),
      ...(element instanceof HTMLButtonElement ? { buttonType: element.type } : {}),
      ...(role === 'radio' || role === 'checkbox'
        ? { checked: choiceState(element.getAttribute('aria-checked'), role === 'checkbox') }
        : {}),
      ...(element.matches('button[aria-pressed]')
        ? { pressed: choiceState(element.getAttribute('aria-pressed')) }
        : {}),
      required: nativeRequired,
      // A shared question label repeats on every option, so the marker stays on the control's own label.
      ...(!question &&
      !nativeRequired &&
      (ancestor?.getAttribute('aria-required') === 'true' ||
        /\*\s*$/.test(label) ||
        (shown(element) && /\*\s*$/.test(entryLabel)))
        ? { requiredMarker: true as const }
        : {}),
      visible:
        element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden',
      disabled: element.matches(':disabled') || !!element.closest('[aria-disabled="true"]'),
      accept: text(element.getAttribute('accept') ?? ''),
      ...(field.maxLength >= 0 ? { maxLength: field.maxLength } : {}),
      constraints: {
        minLength: attribute(element, 'minlength'),
        maxLength: attribute(element, 'maxlength'),
        min: attribute(element, 'min'),
        max: attribute(element, 'max'),
        step: attribute(element, 'step'),
        uploadSizeLimit: 'unknown',
      },
      options:
        options?.slice(0, 100).map((option) => text(option.text)) ??
        (option && option !== question ? [option] : []),
      ...(options
        ? {
            optionsTotal: options.length,
            optionsTruncated:
              options.length > 100 ||
              options.slice(0, 100).some((option) => redact(option.text).trim().length > 500),
          }
        : {}),
      ...(group ? { group } : {}),
    };
  });
  return {
    controls,
    overflow: entries.length > 100,
    // Private fingerprint inputs are read with the metadata and never returned to agents.
    html: document.documentElement.outerHTML,
    values: Array.from(document.querySelectorAll<HTMLInputElement>(native)).map((field) => ({
      value: field.value,
      checked: field.checked,
    })),
  };
};
