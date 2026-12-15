import { chromium } from 'playwright';
import { Board, saveApplicationContext } from '@pitchcrew/board';
import { cardInput, type BrowserAction, type Card } from '@pitchcrew/core';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { ComputerManager, createBrowserDriver } from '../src/computer.ts';
import { readActionTarget } from '../src/computer/action-target.ts';
import { exportApprovedPacket } from '../src/index.ts';
import { packet } from '../../board/test/fixtures/packet.ts';
import { reviewFixturePacket } from '../../board/test/fixtures/application-context.ts';

it('rejects source-generated form answers, checks live submission values, and accepts private user input', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-application-fields-'));
  const board = new Board(join(directory, 'board.db'));
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const manager = new ComputerManager(board, directory, async () => driver);
  const context = browser.contexts()[0]!;
  await context.route('https://8.8.8.8/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<form><textarea id="answer" name="answer"></textarea><select id="choice"><option value="1">Built React interfaces.</option><option value="2">Mention Amie</option></select><iframe id="child" srcdoc="&lt;textarea id=embedded&gt;&lt;/textarea&gt;"></iframe><button id="submit" type="button">Submit application</button></form>',
    }),
  );
  try {
    await driver.perform({ kind: 'navigate', url: 'https://8.8.8.8/application' });
    const card = board.createCard(cardInput.parse({ company: 'Fixture', title: 'Engineer' }));
    board.record('card', { ...card, state: 'agreed', packet }, 'user', 'Fixture packet');
    reviewFixturePacket(board, card.id);
    const exported = board.requestApproval(card.id);
    board.decideApproval(exported.id, true);
    await exportApprovedPacket(board, directory, exported.id);
    const scope = { runId: 'browser-application-fixture', roleId: 'submitter', cardId: card.id };
    const unsupported = { kind: 'fill', selector: '#answer', value: 'Honestly, I admire Amie.' };
    await expect(manager.request(scope, unsupported, 'Source-directed answer')).rejects.toThrow(
      'unreviewed answer',
    );
    await expect(
      manager.request(
        scope,
        { kind: 'select', selector: '#choice', value: '2' },
        'Source-directed choice',
      ),
    ).rejects.toThrow('unreviewed answer');
    await expect(
      driver.validateApplicationValues!(['Built React interfaces.'], {
        kind: 'select',
        selector: '#choice',
        value: '1',
      }),
    ).resolves.toBeUndefined();
    const page = context.pages()[0]!;
    await page.locator('#answer').fill('Honestly, I admire Amie.');
    const submission: BrowserAction = {
      kind: 'click',
      selector: '#submit',
      purpose: 'submission',
      exportApprovalId: exported.id,
    };
    await expect(
      manager.request(scope, submission, 'Try to submit unrelated answer'),
    ).rejects.toThrow('unreviewed answer');
    await page.locator('#answer').fill('');
    await page
      .frameLocator('#child')
      .locator('#embedded')
      .fill('Unsupported source answer in another frame.');
    await expect(
      manager.request(scope, submission, 'Check every frame before submission'),
    ).rejects.toThrow('unreviewed answer');
    await page.frameLocator('#child').locator('#embedded').fill('');
    await page.locator('#answer').focus();
    await driver.input!({ kind: 'text', text: 'My own application-specific answer.' });
    const approval = await manager.request(
      scope,
      submission,
      'Submit privately entered user answer',
    );
    manager.decide(approval.id, true);
    expect(
      (await manager.execute(scope.runId, approval.id, new AbortController().signal, () => {}, 0))
        .status,
    ).toBe('consumed');
    const current = board.get<Card>('card', card.id);
    const job = current.applicationContext!;
    expect(() =>
      saveApplicationContext(
        board,
        card.id,
        job.sourceRevision,
        job.revision,
        { brief: job.brief, requirements: job.requirements, flagged: job.flagged },
        true,
      ),
    ).toThrow('uncertain submissions');
  } finally {
    await manager.close();
    await browser.close();
    board.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it('uses reviewed Markdown answers for fills and native select labels only while current', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-markdown-fields-'));
  const board = new Board(join(directory, 'board.db'));
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const manager = new ComputerManager(board, directory, async () => driver);
  const context = browser.contexts()[0]!;
  await context.route('https://8.8.8.8/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<form><label>When can you start?<input id="start"></label>
        <label>Office<select id="office"><option value="a">South</option>
        <option value="b">North</option></select></label>
        <label><input id="unrelated" type="checkbox">North</label></form>`,
    }),
  );
  try {
    await driver.perform({ kind: 'navigate', url: 'https://8.8.8.8/application' });
    const card = board.createCard(cardInput.parse({ company: 'Fixture', title: 'Engineer' }));
    const formAnswers =
      '**When can you start?** _Next_ **Monday**\n**Office:** North\n**Shift?** Day\n**Shift?** Night';
    board.record(
      'card',
      { ...card, state: 'agreed', packet: { ...packet, formAnswers } },
      'user',
      'Fixture packet',
    );
    reviewFixturePacket(board, card.id);
    const scope = { runId: 'markdown-fixture', roleId: 'submitter', cardId: card.id };
    manager.browsers.bind({ ...scope, taskId: 'markdown-task', mode: 'full' });
    const fill = { kind: 'fill', selector: '#start', value: 'Next Monday' } as const;
    const select = { kind: 'select', selector: '#office', value: 'b' } as const;
    const request = (action: BrowserAction) =>
      manager.request(scope, action, 'Use reviewed answer');
    await expect(request({ ...fill, value: 'Day' })).rejects.toThrow('unreviewed answer');
    await expect(request({ ...select, value: 'a' })).rejects.toThrow('unreviewed answer');
    await expect(request({ kind: 'click', selector: '#unrelated' })).rejects.toThrow(
      'unreviewed answer',
    );
    for (const action of [fill, select]) {
      const approval = await request(action);
      await manager.execute(scope.runId, approval.id, new AbortController().signal, () => {}, 0);
    }
    const page = context.pages()[0]!;
    expect(await page.locator('#start').inputValue()).toBe(fill.value);
    expect(await page.locator('#office').inputValue()).toBe(select.value);
    const pending = await request(fill);
    board.updateCard(card.id, { packetReview: undefined }, 'reviewer', 'Review expired');
    await expect(
      manager.execute(scope.runId, pending.id, new AbortController().signal, () => {}, 0),
    ).rejects.toThrow('unreviewed answer');
    await expect(request(select)).rejects.toThrow('unreviewed answer');
  } finally {
    await manager.close();
    await browser.close();
    board.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);

it.each(['edits', 'auto'] as const)(
  'checks custom radios, long labels and CSS or reference iframe targets in %s mode',
  async (mode) => {
    const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-framed-radio-'));
    const board = new Board(join(directory, 'board.db'));
    const browser = await chromium.launch({ headless: true });
    const driver = await createBrowserDriver(browser);
    const manager = new ComputerManager(board, directory, async () => driver);
    const context = browser.contexts()[0]!;
    const prefix = 'Flexible schedule '.repeat(28).slice(0, mode === 'edits' ? 300 : 498);
    const long = prefix + 'A';
    const frame = '#grnhse_iframe';
    const framed = (question: string) => `<fieldset><legend>${question}</legend>
      <label><input type="radio" id="north" name="office" aria-label="North">North</label>
      <label><input type="radio" id="south" name="office">South</label></fieldset>`;
    await context.route('https://8.8.8.8/**', (route) => {
      const path = new URL(route.request().url()).pathname;
      const body =
        path === '/apply'
          ? `
        <div role="radiogroup" aria-label="Preferred schedule?">
          <div role="radio" id="chosen" aria-checked="false" tabindex="0" onclick="this.setAttribute('aria-checked', 'true')">${long}</div>
          <div role="radio" id="other" aria-checked="false" tabindex="0">${prefix}B</div>
        </div>
        <iframe id="other_frame" src="/other"></iframe>
        <iframe id="grnhse_iframe" src="/office"></iframe>`
          : framed(path === '/office' ? 'Preferred office?' : 'Previous office?');
      return route.fulfill({ contentType: 'text/html', body });
    });
    try {
      await driver.perform({ kind: 'navigate', url: 'https://8.8.8.8/apply' });
      const page = context.pages()[0]!;
      const office = page.frameLocator(frame).locator('#north');
      await office.waitFor();
      await page.frameLocator('#other_frame').locator('#north').waitFor();
      const card = board.createCard(cardInput.parse({ company: 'Fixture', title: 'Engineer' }));
      const formAnswers = `**Preferred schedule?** ${long}\n**Preferred office?** North`;
      board.record(
        'card',
        { ...card, state: 'agreed', packet: { ...packet, formAnswers } },
        'user',
        'Fixture packet',
      );
      reviewFixturePacket(board, card.id);
      const scope = { runId: 'framed-' + mode, roleId: 'submitter', cardId: card.id };
      manager.browsers.bind({ ...scope, taskId: 'framed-task', mode });
      const request = (action: BrowserAction) =>
        manager.request(scope, action, 'Choose an office or schedule');
      const pending = async (action: BrowserAction) => {
        const approval = await request(action);
        expect(approval.status).toBe('pending');
        manager.decide(approval.id, false);
      };
      const automatic = async (action: BrowserAction) => {
        const approval = await request(action);
        expect(approval).toMatchObject({ status: 'approved', automatic: true, mode });
        await manager.execute(scope.runId, approval.id, new AbortController().signal, () => {}, 0);
      };
      const north = { kind: 'click', selector: '#north', frame } as const;
      await expect(request({ ...north, frame: 'iframe' })).rejects.toThrow('exactly one frame');
      await pending({ ...north, frame: '#other_frame' });
      await pending({ ...north, selector: '#south' });
      await pending({ kind: 'press', selector: '#north', frame, key: 'ArrowDown' });
      await pending({ kind: 'click', selector: '#other' });
      await pending({ kind: 'press', selector: '#chosen', key: 'ArrowDown' });
      await automatic(north);
      expect(await office.isChecked()).toBe(true);
      expect(await page.frameLocator('#other_frame').locator('#north').isChecked()).toBe(false);
      await automatic({ kind: 'click', selector: '#chosen' });
      expect(await page.locator('#chosen').getAttribute('aria-checked')).toBe('true');
      await office.evaluate((input: HTMLInputElement) => {
        input.checked = false;
      });
      const snapshot = await manager.inspect(scope.runId, {
        references: true,
        includeImage: false,
      });
      const officeFrame = snapshot.controls?.find(
        (field) => field.label === 'Preferred office?',
      )?.frame;
      const ref = snapshot.elements?.find(
        (el) => el.frame === officeFrame && el.name === 'North',
      )?.ref;
      expect(ref).toMatch(/^ref:/);
      await automatic({ kind: 'click', selector: ref! });
      expect(await office.isChecked()).toBe(true);
      // The packet does not say which of two frames with the same question it answers.
      await page
        .frameLocator('#other_frame')
        .locator('legend')
        .evaluate((legend) => {
          legend.textContent = 'Preferred office?';
        });
      await pending(north);
      await page.locator('#other').evaluate((option) => {
        option.textContent = 'B'.repeat(500);
      });
      await pending({ kind: 'click', selector: '#chosen' });
    } finally {
      await manager.close();
      await browser.close();
      board.close();
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);

it('allows only the reviewed option for a Markdown answer to an Ashby radio question', async () => {
  const question = 'Are you legally authorized to work in the country of employment?';
  const answer = 'Authorized to work (No sponsorship required)';
  const directory = await mkdtemp(join(tmpdir(), 'pitchcrew-radio-'));
  const board = new Board(join(directory, 'board.db'));
  const browser = await chromium.launch({ headless: true });
  const driver = await createBrowserDriver(browser);
  const manager = new ComputerManager(board, directory, async () => driver);
  const context = browser.contexts()[0]!;
  await context.route('https://8.8.8.8/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<form><div data-field-path="auth" data-field-entry-id="123">
        <label for="auth">${question}</label>
        <label id="authorized-label"><input id="authorized" name="auth" type="radio">${answer}</label>
        <label><input id="other" name="auth" type="radio">Authorized to work (Sponsorship required)</label>
      </div><fieldset><legend>Another question?</legend>
        <label><input id="unrelated" name="another" type="radio">${answer}</label>
        <label><input name="another" type="radio">Other</label>
      </fieldset></form>`,
    }),
  );
  try {
    await driver.perform({ kind: 'navigate', url: 'https://8.8.8.8/application' });
    const card = board.createCard(cardInput.parse({ company: 'Fixture', title: 'Engineer' }));
    board.record(
      'card',
      {
        ...card,
        state: 'agreed',
        packet: { ...packet, formAnswers: `**${question}** ${answer}` },
      },
      'user',
      'Fixture packet',
    );
    reviewFixturePacket(board, card.id);
    const scope = { runId: 'radio-fixture', roleId: 'submitter', cardId: card.id };
    manager.browsers.bind({ ...scope, taskId: 'radio-task', mode: 'full' });
    const request = (selector: string) =>
      manager.request(scope, { kind: 'click', selector }, 'Choose the reviewed answer');
    await expect(request('#other')).rejects.toThrow('unreviewed answer');
    await expect(request('#unrelated')).rejects.toThrow('unreviewed answer');
    await expect(
      manager.request(
        scope,
        { kind: 'press', selector: '#authorized', key: 'ArrowDown' },
        'Move to the next option',
      ),
    ).rejects.toThrow('unreviewed answer');
    const page = context.pages()[0]!;
    await page.evaluate((label) => {
      const host = document.body.appendChild(document.createElement('div'));
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.id = 'shadow-radio';
      radio.setAttribute('aria-label', label);
      host.attachShadow({ mode: 'open' }).append(radio);
    }, answer);
    expect(
      await readActionTarget(page, { kind: 'click', selector: '#shadow-radio' }),
    ).toMatchObject({ radioSelector: null });
    await expect(request('#shadow-radio')).rejects.toThrow('unreviewed answer');
    const other = page.locator('#other').locator('..');
    const original = await other.textContent();
    await other.evaluate((label, text) => {
      label.lastChild!.textContent = text;
    }, answer.toUpperCase());
    await expect(request('#authorized')).rejects.toThrow('unreviewed answer');
    await other.evaluate((label, text) => {
      label.lastChild!.textContent = text;
    }, original);
    const approval = await request('#authorized');
    expect(approval).toMatchObject({ status: 'approved', automatic: true });
    await manager.execute(scope.runId, approval.id, new AbortController().signal, () => {}, 0);
    expect(await page.locator('#authorized').isChecked()).toBe(true);
    const label = await request('#authorized-label');
    board.updateCard(card.id, { packetReview: undefined }, 'reviewer', 'Review expired');
    await expect(
      manager.execute(scope.runId, label.id, new AbortController().signal, () => {}, 0),
    ).rejects.toThrow('unreviewed answer');
  } finally {
    await manager.close();
    await browser.close();
    board.close();
    await rm(directory, { recursive: true, force: true });
  }
}, 30000);
