import { chromium, type Browser } from 'playwright';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { cleanup, setup } from './helpers/daemon.ts';

let host: Awaited<ReturnType<typeof setup>>;
let browser: Browser;

beforeAll(async () => {
  host = await setup();
  const { service } = host.daemon;
  service.onboarding.save({ version: 1, status: 'dismissed', step: 0 });
  const quote = 'Built accessible scheduling tools.';
  const names = ['experience.md', 'projects.md', 'volunteering.md', 'courses.md', 'education.md'];
  for (const name of names) await service.saveProfile(name, quote + ' Led a design review.');
  const skills = [
    'Plain language',
    'Resume bullets',
    'Cover letter',
    'Formatting',
    'Concise writing',
  ].map((name) =>
    service.saveSkill({
      name,
      content: 'Fictional guidance.',
      scope: 'roles',
      roleIds: ['writer', 'scout', 'submitter'],
    }),
  );
  for (const [index, tag] of ['Design', 'Engineering', 'Design'].entries()) {
    const card = service.createCard({ company: 'Fictional Studio', title: tag, tags: [tag] });
    const roleId = index === 1 ? 'submitter' : 'scout';
    service.board.record(
      'run',
      {
        id: crypto.randomUUID(),
        roleId,
        cardId: card.id,
        mode: 'chat',
        status: 'completed',
        startedAt: card.createdAt,
        finishedAt: card.updatedAt,
        runtime: 'demo',
        message: 'Done',
        skillUsage: skills.map(({ id }, i) => ({
          id,
          delivery: i === 0 ? 'automatic' : i <= index ? 'on_demand' : 'available',
        })),
      },
      roleId,
      'Fictional task',
    );
    service.board.updateCard(
      card.id,
      {
        packet: {
          resume: quote,
          coverLetter: quote,
          formAnswers: '',
          note: '',
          claims: names.slice(0, index + 1).map((source) => ({ source, claim: quote, quote })),
        },
        packetSkills: skills.map(({ id }, i) => ({
          id,
          delivery: i === 0 ? 'automatic' : i <= index ? 'on_demand' : 'available',
        })),
      },
      'writer',
      'Saved fixture draft',
    );
  }
  browser = await chromium.launch({ headless: true });
}, 60000);

afterAll(async () => {
  await browser?.close();
  await cleanup();
});

test.each([false, true])(
  'filters and expands packet usage in Insights (thread workspace %s)',
  async (thread) => {
    const page = await browser.newPage({
      viewport: { width: 1380, height: 900 },
      reducedMotion: 'reduce',
    });
    try {
      if (thread)
        await page.addInitScript(() =>
          localStorage.setItem('pitchcrew-thread-workspace-v1', 'true'),
        );
      await page.goto(host.daemon.url + '/insights');
      const region = page.getByRole('region', { name: /Profile and skill usage/ });
      await region.getByText('3 packets · 3 agent runs').waitFor();
      if (thread) await page.locator('.thread-insights').waitFor();
      const skill = region.getByRole('listitem').filter({ hasText: 'Resume bullets' });
      expect(await skill.textContent()).toContain('2 of 3 runs');
      expect(await skill.textContent()).toContain('Scout × 1 · Submitter × 1');
      await region.getByRole('button', { name: 'Show all 5 skills' }).click();
      await region.getByText('Concise writing').waitFor();
      await region.getByRole('button', { name: 'Show all 5 notes' }).click();
      await region.getByText('education.md').waitFor();
      await page.getByRole('button', { name: 'Engineering', exact: true }).click();
      await region.getByText('1 packet · 1 agent run').waitFor();
      expect(await skill.textContent()).toContain('1 of 1 run');
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await region.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const id = host.daemon.service.skills().find((entry) => entry.name === 'Resume bullets')!.id;
      await page.goto(host.daemon.url + '/skills?skill=' + id);
      await page
        .getByText('Delivered in 2 of 3 assigned runs · Scout × 1 · Submitter × 1')
        .waitFor();
    } finally {
      await page.close();
    }
  },
  30000,
);
