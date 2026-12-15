import { chromium } from 'playwright';
import { expect, it, vi } from 'vitest';
import { Board } from '@pitchcrew/board';
import {
  cardInput,
  formHasQuestion,
  inspectedApplicationForm,
  type FormAssessment,
} from '@pitchcrew/core';
import { createBrowserDriver } from '../src/computer/driver.ts';
import { saveAssessment } from '../src/computer/submissions.ts';
import { assertFormConstraints, formConstraintsHtml } from './fixtures/form-constraints.ts';

const radios = (name: string) =>
  ['Yes', 'No']
    .map((option) => `<label><input type="radio" name="${name}" required>${option}</label>`)
    .join('');

it('saves question labels for grouped choices and keeps standalone labels in mixed sections', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  const board = new Board(':memory:');
  try {
    const path = 'a20f7704-7cd6-4ee4-8b12-ac0f6a8ea2ac';
    await page.setContent(`
      <div data-field-path="${path}" data-field-entry-id="fictional-field">
        <div><label for="${path}">Can you work weekends?</label></div>
        <div><label for="different">Other text</label></div>
        <div>
          <button aria-pressed="false">Yes</button><button aria-pressed="false">No</button>
          <input type="checkbox" name="${path}" hidden>
        </div>
      </div>
      <fieldset>
        <legend>Do you accept the policy?</legend>
        <div><input type="checkbox" id="ack"><label for="ack">I agree</label></div>
      </fieldset>
      <div role="radiogroup" aria-label="Which shift can you work?">
        <button role="radio" aria-checked="false">Day</button>
      </div>
      <fieldset>
        <legend>Personal information</legend>
        <label>Name<input></label>
        <label>Send me updates<input type="checkbox"></label>
      </fieldset>
      <div role="group" aria-label="Preferences">
        <div role="radiogroup" aria-label="How often?">
          <button role="radio" aria-checked="false">Weekly</button>
        </div>
        <label>Send me alerts<input type="checkbox"></label>
      </div>
    `);
    const snapshot = await driver.snapshot({ includeImage: false });
    const card = board.createCard(cardInput.parse({ company: 'Fictional', title: 'Engineer' }));
    const assessment = saveAssessment(
      board,
      { cardId: card.id, roleId: 'submitter', runId: 'fixture' },
      snapshot,
      { fields: snapshot.controls!.map(({ selector }) => ({ selector })) },
    );
    const form = inspectedApplicationForm({ formAssessments: [assessment] });
    expect(formHasQuestion(form, 'Can you work weekends?')).toBe(true);
    expect(form).toMatchObject({
      fields: [
        { label: 'Can you work weekends?', options: [], visible: false },
        { label: 'Do you accept the policy?', options: ['I agree'], visible: true },
        { label: 'Name', options: [], visible: true },
        { label: 'Send me updates', options: [], visible: true },
        { label: 'Send me alerts', options: [], visible: true },
        { label: 'Can you work weekends?', options: ['Yes'], visible: true },
        { label: 'Can you work weekends?', options: ['No'], visible: true },
        { label: 'Which shift can you work?', options: ['Day'], visible: true },
        { label: 'How often?', options: ['Weekly'], visible: true },
      ],
    });
  } finally {
    board.close();
    await driver.close();
  }
});

it('keeps the entry question on zero-sized native choices with visible labels', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent(`
      <style>input.tiny { width:0; height:0; padding:0; border:none; opacity:0 }</style>
      <div data-field-path="shift" data-field-entry-id="fixture">
        <label for="shift">Which shift?</label>
        <label><input class="tiny" type="radio" name="shift">Day</label>
        <label><input class="tiny" type="radio" name="shift">Night</label>
        <input name="notes">
      </div>
      <input class="tiny" type="checkbox" id="alerts"><label for="alerts">Notify me</label>
      <label><input type="checkbox" hidden>Hidden</label>
      <label><input class="tiny" type="radio" style="visibility:hidden">Hidden</label>
      <label hidden><input class="tiny" type="checkbox">Hidden</label>
      <label><input class="tiny">Invisible text box</label>
    `);
    const snapshot = await driver.snapshot({ includeImage: false });
    expect(snapshot.controls).toMatchObject([
      { label: 'Which shift?', options: ['Day'], visible: true },
      { label: 'Which shift?', options: ['Night'], visible: true },
      { label: 'notes', visible: true },
      { label: 'Notify me', visible: true },
      { visible: false },
      { visible: false },
      { visible: false },
      { visible: false },
    ]);
  } finally {
    await driver.close();
  }
});

it('binds external prompts to their option sets and leaves ambiguous page text out of the form', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  const board = new Board(':memory:');
  try {
    await page.setContent(`<form>
      <div><p>Can you work weekends?</p><div>${radios('weekends')}</div></div>
      <h3 id="days">Which days suit you?</h3>
      <div aria-labelledby="days"><button type="button" aria-pressed="false">Monday</button><button type="button" aria-pressed="false">Friday</button></div>
      <div><p>Can you travel?</p>${radios('first-trip')}</div>
      <div><p>Can you travel?</p>${radios('second-trip')}</div>
      <div><p>How can we help?</p>${radios('one')}${radios('two')}</div>
      <div><p>First question?</p><p>Second question?</p>${radios('unclear')}</div>
      <div><p hidden>Hidden prompt?</p>${radios('hidden-prompt')}</div>
      <p>Can you relocate?</p><div>${radios('relocate')}</div>
      <div><p>Can you start today?</p>${radios('mixed')}<label>Start date<input type="date"></label></div>
      <div><p>Need a hand?</p>${'<input type="radio" name="shifts" aria-label="Can you work shifts?">'.repeat(2)}</div>
      <h3 id="preferences">Preferences</h3>
      <div aria-labelledby="preferences"><button aria-pressed="false">Send email alerts</button><button aria-pressed="false">Show my profile</button></div>
      <p id="trips">Which trips can you take?</p>
      <div aria-labelledby="trips">${['Yes', 'No', 'Yes', 'No'].map((option) => `<button aria-pressed="false">${option}</button>`).join('')}</div>
    </form>`);
    const snapshot = await driver.snapshot({ includeImage: false });
    const card = board.createCard(cardInput.parse({ company: 'Fictional', title: 'Engineer' }));
    const assessment = saveAssessment(
      board,
      { cardId: card.id, roleId: 'submitter', runId: 'fixture' },
      snapshot,
      {
        fields: snapshot.controls!.map(({ selector }) => ({ selector })),
      },
    );
    const form = inspectedApplicationForm({ formAssessments: [assessment] });
    expect(formHasQuestion(form, 'Can you work weekends?')).toBe(true);
    expect(formHasQuestion(form, 'Which days suit you?')).toBe(true);
    expect(formHasQuestion(form, 'Can you relocate?')).toBe(true);
    expect(
      assessment.fields.filter((field) => field.label === 'Which days suit you?'),
    ).toMatchObject([{ options: ['Monday'] }, { options: ['Friday'] }]);
    expect(formHasQuestion(form, 'Send email alerts')).toBe(true);
    expect(formHasQuestion(form, 'Can you work shifts?')).toBe(true);
    expect(assessment.fields.slice(0, 2)).toMatchObject([
      { label: 'Can you work weekends?', options: ['Yes'] },
      { label: 'Can you work weekends?', options: ['No'] },
    ]);
    expect(assessment.fields.filter((field) => field.label === 'Can you travel?')).toHaveLength(4);
    for (const prompt of [
      'Can you travel?',
      'How can we help?',
      'First question?',
      'Second question?',
      'Hidden prompt?',
      'Can you start today?',
      'Need a hand?',
      'Preferences',
      'Which trips can you take?',
    ])
      expect(formHasQuestion(form, prompt), prompt).toBe(false);
  } finally {
    board.close();
    await driver.close();
  }
});

it('resolves the question for named radios inside labelled containers', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent(`<form>
      <section aria-labelledby="section-heading"><h2 id="section-heading">Work authorization</h2>
        <p>Will you require sponsorship?</p>${radios('sponsorship')}</section>
      <p id="location">Can you relocate?</p><div aria-labelledby="location">
        ${'<input type="radio" name="location" aria-label="Where can you work?">'.repeat(2)}</div>
      <div aria-labelledby="missing"><p>Can you travel?</p>${radios('travel')}</div>
      <p>Can you work remotely?</p><section aria-labelledby="missing">${radios('remote')}</section>
      <h3 id="shift">Select your shift</h3><div aria-labelledby="shift">${radios('shift')}</div>
      <section aria-labelledby="other-heading"><h2 id="other-heading">Employment history</h2>
        ${radios('history')}</section>
      <div role="region" aria-labelledby="region-heading"><h2 id="region-heading">Where have you worked?</h2>
        <p>Can we contact your employer?</p>${radios('reference')}</div>
      <div aria-labelledby="shift"><p>First question?</p><p>Second question?</p>${radios('unclear')}</div>
    </form>`);
    const { controls } = await driver.snapshot({ includeImage: false });
    for (const [index, question] of [
      'Will you require sponsorship?',
      'Where can you work?',
      'Can you travel?',
      'Can you work remotely?',
      'Select your shift',
      '',
      'Can we contact your employer?',
      '',
    ].entries()) {
      const expected = question ? [question, question] : ['Yes', 'No'];
      expect
        .soft(controls!.slice(index * 2, index * 2 + 2).map((control) => control.label))
        .toEqual(expected);
    }
  } finally {
    await driver.close();
  }
});

it('only infers a single visible prompt that belongs to the wrapped radio set', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent(`<form>
      <div><p aria-hidden="true">Hidden prompt?</p>${radios('hidden')}</div>
      <div><p contenteditable="true">Editable prompt?</p>${radios('editable')}</div>
      <div><label for="other">Other field?</label>${radios('other-field')}</div>
      <div><label>Can you work nights?</label>${radios('nights')}</div>
      <p>First prompt?</p><p>Second prompt?</p><div>${radios('competing')}</div>
    </form>`);
    const { controls } = await driver.snapshot({ includeImage: false });
    expect(
      controls!.filter((control) => control.type === 'radio').map((control) => control.label),
    ).toEqual([
      'Yes',
      'No',
      'Yes',
      'No',
      'Yes',
      'No',
      'Can you work nights?',
      'Can you work nights?',
      'Yes',
      'No',
    ]);
  } finally {
    await driver.close();
  }
});

it('keeps same-label choices in distinct questions, forms and frames separate', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  const board = new Board(':memory:');
  try {
    const radio = (name: string, label: string) =>
      `<input type="radio" name="${name}" aria-label="${label}" required>`;
    const preferences = (option: string) =>
      `<fieldset><legend>Preferences?</legend><label>${option}<input type="checkbox"></label></fieldset>`;
    await page.setContent(`
      <form>
        ${radio('location', 'Which location?')}
        ${radio('shift', 'Which shift?').repeat(2)}
        ${radio('start', 'Available?')}${radio('end', 'Available?')}
        ${radio('travel', 'Can you travel?')}
      </form>
      <form>${radio('travel', 'Can you travel?')}</form>
      <fieldset><legend>Which days?</legend>
        <label>Monday<input type="checkbox"></label><label>Friday<input type="checkbox"></label>
      </fieldset>
      ${preferences('Email')}${preferences('Phone')}
      <div role="radiogroup">
        ${['first', 'second']
          .map(
            (id) => `<p id="${id}">Which days suit you?</p>
          <div aria-labelledby="${id}"><button aria-pressed="false">Monday</button><button aria-pressed="false">Friday</button></div>`,
          )
          .join('')}
      </div>
      <iframe></iframe>
    `);
    await page.frames()[1]!.setContent(radio('location', 'Which location?'));
    const snapshot = await driver.snapshot({ includeImage: false });
    const card = board.createCard(cardInput.parse({ company: 'Fictional', title: 'Engineer' }));
    const assessment = saveAssessment(
      board,
      { cardId: card.id, roleId: 'submitter', runId: 'fixture' },
      snapshot,
      { fields: snapshot.controls!.map(({ selector, frame }) => ({ selector, frame })) },
    );
    const form = inspectedApplicationForm({ formAssessments: [assessment] });
    expect(formHasQuestion(form, 'Which shift?')).toBe(true);
    expect(formHasQuestion(form, 'Which days?')).toBe(true);
    const rows = assessment.fields.filter((field) => field.label === 'Which days suit you?');
    expect(rows).toHaveLength(4);
    const ids = rows.map((field) => field.choiceGroup);
    expect(ids).toEqual([expect.any(Number), ids[0], expect.any(Number), ids[2]]);
    expect(ids[0]).not.toBe(ids[2]);
    expect(formHasQuestion(form, 'Which days suit you?')).toBe(false);
    for (const label of ['Available?', 'Can you travel?', 'Which location?', 'Preferences?'])
      expect(formHasQuestion(form, label), label).toBe(false);
  } finally {
    board.close();
    await driver.close();
  }
});

it('inspects bounded declared constraints and semantic groups, persists them without private values', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  const board = new Board(':memory:');
  try {
    await page.setContent(formConstraintsHtml);
    const snapshot = await driver.snapshot({ includeImage: false });
    assertFormConstraints(snapshot);
    const card = board.createCard(cardInput.parse({ company: 'Fictional', title: 'Engineer' }));
    const assessment = saveAssessment(
      board,
      { cardId: card.id, roleId: 'submitter', runId: 'fixture' },
      snapshot,
      { fields: snapshot.controls!.map(({ selector }) => ({ selector })) },
    );
    const form = inspectedApplicationForm({ formAssessments: [assessment] });
    expect(form?.status).toBe('inspected');
    if (form?.status !== 'inspected') throw new Error('Expected inspected requirements');
    for (const [index, field] of form.fields.entries()) {
      const control = snapshot.controls![index]!;
      expect(field.constraints).toEqual(control.constraints);
      expect(field.group).toEqual(control.group);
      expect(field.optionsTotal).toEqual(control.optionsTotal);
      expect(field.optionsTruncated).toEqual(control.optionsTruncated);
      expect(field.buttonType).toEqual(control.buttonType);
      expect(field.assessed).toBe(true);
      expect(await page.locator(control.selector).count()).toBe(1);
    }
    expect(JSON.stringify(form)).not.toContain('Private draft');
    expect(JSON.stringify(form)).not.toContain('selector');
    for (const control of [
      ...assessment.fields,
      ...(assessment.page.controls ?? []),
      ...form.fields,
    ]) {
      expect(control).not.toHaveProperty('checked');
      expect(control).not.toHaveProperty('pressed');
    }
    const initialDigest = snapshot.digest;
    await page.getByRole('button', { name: 'Selected toggle', exact: true }).evaluate((element) => {
      element.setAttribute('aria-pressed', 'false');
    });
    const changedState = await driver.snapshot({ includeImage: false });
    expect(
      changedState.controls?.find((control) => control.label === 'Selected toggle')?.pressed,
    ).toBe(false);
    expect(changedState.digest).not.toBe(initialDigest);
    board.rebuild();
    expect(board.get<FormAssessment>('form_assessment', assessment.id)).toEqual(assessment);
    await page.locator('#summary').evaluate((field) => {
      field.setAttribute('minlength', '21');
    });
    expect((await driver.snapshot({ includeImage: false })).digest).not.toBe(snapshot.digest);
  } finally {
    board.close();
    await driver.close();
  }
});

it('rejects non-fillable fields before approval and allows their editable replacements', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  try {
    const page = browser.contexts()[0].pages()[0];
    await page.setContent(`<input style="width:0;padding:0;border:0"><input readonly>
      <textarea disabled></textarea><select></select><input type="checkbox">
      <div role="textbox" aria-label="Placeholder">Placeholder</div>`);
    const { controls } = await driver.snapshot({ includeImage: false });
    expect(controls![0]!.visible).toBe(false);
    for (const { selector } of controls!)
      await expect(driver.validate!({ kind: 'fill', selector, value: 'Draft' })).rejects.toThrow(
        /visible, editable/,
      );
    await page.setContent('<input><div role="textbox" contenteditable="true"></div>');
    for (const { selector } of (await driver.snapshot({ includeImage: false })).controls!)
      await expect(
        driver.validate!({ kind: 'fill', selector, value: 'Draft' }),
      ).resolves.toBeUndefined();
  } finally {
    await driver.close();
  }
});

it('inspects editable chat boxes without copying their contents into form evidence', async () => {
  const browser = await chromium.launch({ headless: true });
  const chat = await createBrowserDriver(browser);
  try {
    const page = browser.contexts()[0].pages()[0];
    await page.setContent(`
      <div role="textbox" aria-label="Message" contenteditable="true" aria-required="true">Private draft</div>
      <div contenteditable="plaintext-only" aria-label="Note">Private note</div>
      <textarea role="textbox" aria-label="Native"></textarea>`);
    const { controls } = await chat.snapshot({ includeImage: false });
    expect(controls?.map((field) => field.label)).toEqual(['Native', 'Message', 'Note']);
    expect(controls![1]).toMatchObject({ type: 'textbox', required: true, visible: true });
    expect(JSON.stringify(controls)).not.toContain('Private');
    await page.locator(controls![1]!.selector).fill('Updated');
    expect(await page.getByRole('textbox', { name: 'Message' }).textContent()).toBe('Updated');
  } finally {
    await chat.close();
  }
});

it('reads custom dropdowns and only their linked options, without duplicating wrapped inputs', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  try {
    const page = browser.contexts()[0].pages()[0];
    await page.setContent(`
      <label for="schedule">Schedule *</label>
      <button id="schedule" type="button" role="combobox" aria-controls="shifts">Choose</button>
      <div role="listbox" id="shifts"><div role="option">Day</div><div role="option">Night</div></div>
      <div role="option">Unrelated</div>
      <div role="combobox" aria-label="City" aria-owns="cities"><input></div>
      <div role="listbox" id="cities"><div role="option">Oslo</div></div>
      <div role="combobox" aria-label="Country" aria-expanded="false"></div>`);
    const { controls } = await driver.snapshot({ includeImage: false });
    expect(controls).toHaveLength(3);
    expect(controls).toMatchObject([
      { label: 'City', options: ['Oslo'] },
      {
        label: 'Schedule *',
        type: 'combobox',
        requiredMarker: true,
        options: ['Day', 'Night'],
        optionsTotal: 2,
        optionsTruncated: false,
      },
      { label: 'Country', options: [], optionsTruncated: true },
    ]);
    expect(await page.locator(controls![1]!.selector).getAttribute('id')).toBe('schedule');
    await page.setContent(`<label for="region">Region *</label>
      <div role="combobox" id="region" aria-controls="regions">Choose<input type="hidden" value="internal"></div>
      <div role="listbox" id="regions"><div role="option">West</div></div>`);
    const updated = await driver.snapshot({ includeImage: false });
    expect(updated.controls?.filter((field) => field.visible)).toMatchObject([
      { type: 'combobox', label: 'Region *', requiredMarker: true, options: ['West'] },
    ]);
  } finally {
    await driver.close();
  }
});

it('retains frame selectors and reports control overflow without claiming completeness', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent(
      '<iframe></iframe>' + '<input>'.repeat(101) + '<input aria-label="Late resume" type="file">',
    );
    await page
      .frames()[1]!
      .setContent('<label>Frame score<input type="number" min="1" max="5" step="any"></label>');
    const snapshot = await driver.snapshot({ includeImage: false });
    expect(snapshot.controls).toHaveLength(103);
    const board = new Board(':memory:');
    try {
      const card = board.createCard(cardInput.parse({ company: 'Fixture', title: 'Engineer' }));
      const saved = saveAssessment(
        board,
        { cardId: card.id, roleId: 'submitter', runId: 'long-form' },
        snapshot,
        { fields: snapshot.controls!.map(({ selector, frame }) => ({ selector, frame })) },
      );
      expect(saved.fields[101]).toMatchObject({
        type: 'file',
        label: 'Late resume',
        assessed: true,
      });
    } finally {
      board.close();
    }
    const field = snapshot.controls!.find((control) => control.label === 'Frame score')!;
    expect(field).toMatchObject({
      frame: expect.any(String),
      constraints: { step: { status: 'declared', value: 'any' } },
    });
    expect(snapshot.uninspected).toEqual([]);
    expect(await page.frameLocator(field.frame!).locator(field.selector).count()).toBe(1);
    await page.setContent('<input>'.repeat(1001));
    const overflow = await driver.snapshot({ includeImage: false });
    expect(overflow.controls).toHaveLength(1000);
    expect(overflow.uninspected).toContain('More than 1000 controls on the page');
  } finally {
    await driver.close();
  }
});

it('keeps main-document field evidence when a widget contains a second body or page text is unavailable', async () => {
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const page = browser.contexts()[0].pages()[0];
  try {
    await page.setContent(
      '<label>Work sample<input required maxlength="80"></label><div id="widget"></div>',
    );
    await page.locator('#widget').evaluate((el) => {
      el.attachShadow({ mode: 'open' }).append(document.createElement('body'));
    });
    expect(await page.locator('body').count()).toBe(2);
    const snapshot = await driver.snapshot({ includeImage: false });
    expect(snapshot.uninspected).toEqual([]);
    expect(snapshot.text).toContain('Work sample');
    expect(snapshot.controls).toMatchObject([
      { label: 'Work sample', required: true, maxLength: 80 },
    ]);

    const root = page.mainFrame().locator(':root');
    vi.spyOn(root, 'ariaSnapshot').mockRejectedValue(new Error('Text unavailable'));
    const locate = page.mainFrame().locator.bind(page.mainFrame());
    vi.spyOn(page.mainFrame(), 'locator').mockImplementation((selector, options) =>
      selector === ':root' ? root : locate(selector, options),
    );
    const partial = await driver.snapshot({ includeImage: false });
    expect(partial.controls).toEqual(snapshot.controls);
    expect(partial.uninspected).toContain('Unavailable frame text: about:blank');
  } finally {
    await driver.close();
  }
});
