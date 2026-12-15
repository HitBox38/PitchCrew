import { formControlTextLimit, type FormControl } from '@pitchcrew/core';

export const formControlConfig = {
  textLimit: formControlTextLimit,
  native: 'input,textarea,select',
  custom: '[role="radio"],[role="checkbox"],button[aria-pressed]',
};

/** Evaluated on the frame element in its parent document. Only top-level children are inspected. */
export const inspectedFrameSelector = (element: Element) => {
  if (window !== window.top) return null;
  const index = [...document.querySelectorAll('iframe,frame')].indexOf(element);
  return index < 0 ? null : `:nth-match(:is(iframe,frame), ${index + 1})`;
};

/** Serialized into each inspected frame; no page handlers or validation methods are invoked. */
export const readFormControls = ({
  credentials,
  controlOffset,
  controlLimit,
  config: { native, custom, textLimit },
}: {
  credentials: string;
  controlOffset: number;
  controlLimit: number;
  config: typeof formControlConfig;
}) => {
  const dropdowns = '[role="combobox"],button[aria-haspopup="listbox"]';
  const editors =
    '[role="textbox"],[contenteditable="true" i],[contenteditable=""],[contenteditable="plaintext-only" i]';
  const groupSelector = 'fieldset,[role="group"],[role="radiogroup"]';
  const choices = `input[type="radio"],input[type="checkbox"],${custom}`;
  const entrySelector = '[data-field-path][data-field-entry-id]';
  const otherFields = `:is(${native},${editors},${dropdowns},button):not(:is(${choices},input[type="hidden"]))`;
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
  const text = (value: string) => redact(value).trim().slice(0, textLimit);
  const content = (element: Element | null) => {
    if (!element) return '';
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const parts: string[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode;
      if (!node.parentElement?.closest(`${native},${editors}`)) parts.push(node.textContent ?? '');
    }
    return parts.join('');
  };
  const labelledBy = (element: Element) =>
    element
      .getAttribute('aria-labelledby')
      ?.trim()
      .split(/\s+/)
      .slice(0, 10)
      .map((id) => content(document.getElementById(id)))
      .join(' ')
      .trim() || '';
  const name = (element: Element) =>
    labelledBy(element) || element.getAttribute('aria-label')?.trim() || '';
  const controlLabel = (element: Element) =>
    name(element) ||
    Array.from((element as HTMLInputElement).labels ?? [], (label) => content(label).trim())
      .filter(Boolean)
      .join(' ') ||
    (element.matches(custom) ? content(element).trim() : '') ||
    element.getAttribute('title')?.trim() ||
    '';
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
  const shown = (node: Element) => {
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && getComputedStyle(node).visibility === 'visible';
  };
  // A styled choice can collapse the native box and render its target in the label.
  const shownControl = (node: Element) =>
    shown(node) ||
    (node instanceof HTMLInputElement &&
      (node.type === 'radio' || node.type === 'checkbox') &&
      node.getClientRects().length > 0 &&
      getComputedStyle(node).visibility === 'visible' &&
      Array.from(node.labels ?? []).some(shown));
  const questionText = /[?？]\s*\*?$/;
  const localPrompt = (node: Element | null) => {
    if (
      !(node instanceof HTMLElement) ||
      !node.matches('p,span,div,h1,h2,h3,h4,h5,h6,label:not([for])') ||
      !shown(node) ||
      node.isContentEditable ||
      node.closest('[aria-hidden="true"]') ||
      node.querySelector(`${native},${custom},a,p,div,label,[contenteditable]`)
    )
      return '';
    const prompt = node.innerText.trim();
    return questionText.test(prompt) ? text(prompt) : '';
  };
  const externalPrompts = new WeakMap<Element, { scope: Element; label: string } | null>();
  const namedRadioPrompt = (scope: Element, options: Element[]) => {
    const first = options[0]!;
    const existing = controlLabel(first);
    if (existing && options.every((option) => controlLabel(option) === existing)) return '';
    const choiceRow =
      scope.matches('div,ol,ul') &&
      [null, 'none', 'presentation', 'list'].includes(scope.getAttribute('role'));
    const explicit = text(labelledBy(scope));
    const prompts = Array.from(scope.children)
      .filter((child) => child.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)
      .map(localPrompt)
      .filter((prompt) => prompt && (choiceRow || prompt !== explicit));
    if (prompts.length) return prompts.length === 1 ? prompts[0]! : '';
    // Section and landmark names describe the region. Only a plain choice row can borrow a label.
    if (explicit) return choiceRow ? explicit : '';
    const previous = scope.previousElementSibling;
    if (scope.matches('form') || localPrompt(previous?.previousElementSibling ?? null)) return '';
    return localPrompt(previous);
  };
  const externalChoicePrompt = (element: Element) => {
    const cached = externalPrompts.get(element);
    if (cached !== undefined) return cached;
    let scope = element.parentElement;
    if (!scope) return null;
    const namedRadio =
      element instanceof HTMLInputElement && element.type === 'radio' && element.name;
    let options: Element[];
    if (namedRadio) {
      options = Array.from(document.getElementsByName(element.name)).filter(
        (node) =>
          node instanceof HTMLInputElement && node.type === 'radio' && node.form === element.form,
      );
      // The smallest container holding the entire native set is its only candidate owner.
      while (scope && !options.every((option) => scope!.contains(option)))
        scope = scope.parentElement;
    } else {
      // Without a native group, require the row itself to reference its question.
      if (!scope.hasAttribute('aria-labelledby')) return null;
      options = Array.from(scope.children);
      if (
        !options.every(
          (option) =>
            option.matches(choices) &&
            !(option instanceof HTMLInputElement && option.type === 'radio' && option.name) &&
            option.tagName === element.tagName &&
            option.getAttribute('type') === element.getAttribute('type') &&
            option.getAttribute('role') === element.getAttribute('role'),
        )
      )
        return null;
      const labels = options.map((option) => text(controlLabel(option)));
      if (labels.includes('') || new Set(labels).size !== labels.length) return null;
    }
    let label = '';
    if (
      scope &&
      options.length > 1 &&
      scope.matches('div,section,ol,ul,form') &&
      isChoiceGroup(scope) &&
      !scope.querySelector(`form,${entrySelector}`) &&
      scope.querySelectorAll(choices).length === options.length
    ) {
      if (namedRadio) {
        label = namedRadioPrompt(scope, options);
      } else if (!scope.matches('form')) {
        const explicit = text(labelledBy(scope));
        if (questionText.test(explicit)) label = explicit;
      }
    }
    const prompt = scope && label ? { scope, label } : null;
    for (const option of options) externalPrompts.set(option, prompt);
    return prompt;
  };
  // The first shown control carries the entry question. Later split inputs keep their own names.
  const firstShownNative = (entry: Element) =>
    Array.from(entry.querySelectorAll('input,textarea,select')).find(
      (candidate) =>
        !(candidate instanceof HTMLInputElement && candidate.type === 'hidden') &&
        shownControl(candidate),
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
  const linkedOptions = (element: Element) => {
    const id = element.getAttribute('aria-controls') || element.getAttribute('aria-owns');
    const list = id
      ? document.getElementById(id.trim())
      : element.querySelector('[role="listbox"]');
    if (!list?.matches('[role="listbox"]')) return;
    return Array.from(
      list.querySelectorAll('[role="option"]'),
      (item) => name(item) || content(item),
    );
  };
  const entries = [native, custom, editors, dropdowns].flatMap((selector) =>
    Array.from(document.querySelectorAll(selector))
      .map((element, index) => ({
        element,
        selector: `:nth-match(:is(${selector}), ${index + 1})`,
      }))
      .filter(({ element }) => {
        if (selector === native) return true;
        if (element.matches(native)) return false;
        if (selector === dropdowns)
          return (
            !element.matches(custom) &&
            !Array.from(element.querySelectorAll(`${native},${editors}`)).some(shown)
          );
        return selector === custom || !element.matches(`${custom},${dropdowns}`);
      }),
  );
  const controls: FormControl[] = entries.slice(0, controlLimit).map(({ element, selector }) => {
    const field = element as HTMLInputElement;
    const role = element.getAttribute('role');
    const type =
      role === 'radio' || role === 'checkbox'
        ? role
        : element.matches('button[aria-pressed]')
          ? 'toggle'
          : !element.matches(native) && element.matches(dropdowns)
            ? 'combobox'
            : !element.matches(native) && element.matches(editors)
              ? 'textbox'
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
    const semanticQuestion = choice ? entryLabel || (choiceParent && group?.label) : '';
    const external = choice && !semanticQuestion ? externalChoicePrompt(element) : null;
    const question = semanticQuestion || external?.label;
    const choiceGroup = choice
      ? choiceGroupId(entryLabel ? entry : null, external?.scope ?? choiceParent, element)
      : undefined;
    const controlName =
      controlLabel(element) || (element.matches(dropdowns) ? associatedLabel(element) : '');
    const ancestor = element.parentElement?.closest(`[role="combobox"],${entrySelector}`);
    const combo = ancestor?.getAttribute('role') === 'combobox' && shown(element) ? ancestor : null;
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
    const visible = shownControl(element);
    const dropdown = element.matches(dropdowns) ? element : combo;
    const options =
      element instanceof HTMLSelectElement
        ? Array.from(element.options, (option) => option.text)
        : dropdown
          ? linkedOptions(dropdown)
          : undefined;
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
        (visible && /\*\s*$/.test(entryLabel)))
        ? { requiredMarker: true as const }
        : {}),
      visible,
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
      options: options?.slice(0, 100).map(text) ?? (option && option !== question ? [option] : []),
      ...(options
        ? {
            optionsTotal: options.length,
            optionsTruncated:
              options.length > 100 ||
              options.slice(0, 100).some((option) => redact(option).trim().length > textLimit),
          }
        : dropdown
          ? { optionsTruncated: true }
          : {}),
      ...(group ? { group } : {}),
    };
  });
  return {
    controls,
    overflow: entries.length > controlLimit,
    // Private fingerprint inputs are read with the metadata and never returned to agents.
    html: document.documentElement.outerHTML,
    values: Array.from(document.querySelectorAll<HTMLInputElement>(native)).map((field) => ({
      value: field.value,
      checked: field.checked,
    })),
  };
};
