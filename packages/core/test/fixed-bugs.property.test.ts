// shortcut: layout, copy, smoke and process-lifecycle fixes have no input domain a generator can check.
import { expect, it } from 'vitest';
import fc from 'fast-check';
import { extractedJobSchema } from '../src/application-context.ts';
import {
  browserActionAllowed,
  browserActionAsked,
  browserActionDone,
  browserActionParts,
  browserActionPublic,
  browserActionSummary,
  middleTruncate,
  publicText,
} from '../src/browser-action-labels.ts';
import type { Card } from '../src/cards.ts';
import { mentionedParticipants } from '../src/chat-references.ts';
import type { BrowserSnapshot } from '../src/computer.ts';
import {
  formChoiceIsCurrent,
  formRequirementKey,
  inspectedFormRequirements,
} from '../src/form-requirements.ts';
import { importLimits } from '../src/import-limits.ts';
import { planImportRow, type ApplicationImportRow } from '../src/imports.ts';
import { lessonLimits } from '../src/insights.ts';
import { lifecycles } from '../src/lifecycles.ts';
import { recognizeJobLink } from '../src/job-link-recognition.ts';
import {
  failureCategory,
  failureDetails,
  sanitizeLogCorrelation,
  sanitizeOperationalLog,
} from '../src/operational-logs.ts';
import { packetFileName, packetNameStem } from '../src/packet-files.ts';
import {
  crewTransitions,
  reworkTransitions,
  states,
  transitions,
  type CardState,
} from '../src/states.ts';
import { activityLine, clipText, redactCredentials, redactValues } from '../src/tool-activity.ts';

const runs = { numRuns: 40 };
const letters = [...'abcdefghijklmnopqrstuvwxyz'];
const letter = fc.constantFrom(...letters);
const word = fc.string({ unit: letter, minLength: 1, maxLength: 12 });
const alnum = fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
const alnumString = (minLength: number, maxLength: number) =>
  fc.string({ unit: alnum, minLength, maxLength });
const digits = fc.string({
  unit: fc.constantFrom(...'0123456789'),
  minLength: 6,
  maxLength: 10,
});
const token = digits.map((value) => `tok${value}`);
const hex = (length: number) =>
  fc
    .string({
      unit: fc.constantFrom(...'0123456789abcdef'),
      minLength: length,
      maxLength: length,
    })
    .map((value) => `${value.slice(0, -1)}a`);
const slug = word.map((value) => (value === 'embed' ? 'acme' : value));
const uid = fc
  .tuple(alnumString(1, 4), alnumString(1, 4))
  .map(([left, right]) => `${left}.${right}`);
const loneSurrogate = (text: string) =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);
const reverseKeys = <T extends object>(value: T): T => {
  const copy = {} as T;
  for (const key of Object.keys(value).reverse()) copy[key as keyof T] = value[key as keyof T];
  return copy;
};
const reaches = (from: CardState, to: CardState, blocked?: CardState) => {
  const seen = new Set<CardState>([from]);
  const queue = [from];
  while (queue.length) {
    const current = queue.pop()!;
    if (current === to) return true;
    for (const next of transitions[current]) {
      if (next === blocked || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return false;
};
const application = (overrides: Partial<ApplicationImportRow> = {}): ApplicationImportRow => ({
  company: 'Northwind',
  title: 'Engineer',
  titleDerived: false,
  attempt: 1,
  location: '',
  url: '',
  jobIdentifier: '',
  state: 'interviewing',
  history: [],
  tags: [],
  notes: '',
  lessons: '',
  ...overrides,
});
const day = (now: number, daysAgo: number) => new Date(now - daysAgo * 86_400_000).toISOString();
const page: BrowserSnapshot = {
  url: 'https://jobs.example.com/apply',
  title: 'Apply',
  text: '',
  screenshot: '',
  digest: 'page',
  elements: [{ ref: 'target', tag: 'input', name: 'City' }],
};

it('keeps a leading address list and treats and, AND and & as separators', async () => {
  await fc.assert(
    fc.property(
      fc
        .uniqueArray(word, { minLength: 2, maxLength: 4 })
        .chain((participants) =>
          fc
            .tuple(
              fc.shuffledSubarray(participants, { minLength: 1 }),
              fc.constantFrom(', ', ' and ', ' AND ', ' & ', ' And '),
            )
            .map(([leading, joiner]) => ({ participants, leading, joiner })),
        ),
      ({ participants, leading, joiner }) => {
        const later = participants.find((id) => !leading.includes(id));
        const addressed = leading.map((id) => `@${id}`).join(joiner);
        const text = later
          ? `${addressed} Please ask @${later} later.`
          : `${addressed} Please look.`;
        expect(mentionedParticipants(text, participants)).toEqual(
          participants.filter((id) => leading.includes(id)),
        );
        const one = participants[0]!;
        expect(mentionedParticipants(`Please ask @${one} to check.`, participants)).toEqual([one]);
        expect(mentionedParticipants('Hello there.', participants)).toEqual(participants);
        expect(mentionedParticipants(`\`@${one}\` hello`, participants)).toEqual(participants);
        expect(mentionedParticipants(`https://example.com/@${one}`, participants)).toEqual(
          participants,
        );
        expect(mentionedParticipants(`@not-a-role hello @${one}`, participants)).toEqual([]);
      },
    ),
    runs,
  );
});

it('keeps combining marks in export filenames and drops everything else', async () => {
  await fc.assert(
    fc.property(word, (name) => {
      expect(packetNameStem('a\u0301')).toBe('á');
      expect(packetNameStem('a\u0327')).toContain('\u0327');
      expect(packetNameStem(`Ada ${name}`)).toBe(`Ada_${name}`);
      expect(packetNameStem(`Ada\u00A0${name}`)).toBe(`Ada_${name}`);
      expect(packetNameStem(`Ada! ${name}`)).toBe(packetNameStem(`Ada ${name}`));
      expect(packetNameStem('***')).toBe('');
      expect([...packetNameStem('é'.repeat(80))]).toHaveLength(60);
      expect(packetFileName(`# a\u0327 ${name}\n`, 'resume', 'pdf')).toContain('\u0327');
      expect(packetFileName('No heading here\n', 'coverLetter', 'docx')).toBe('cover_letter.docx');
      const stem = packetNameStem(`  ${name}  `);
      expect(stem).toBe(name);
      expect(stem.length).toBeLessThanOrEqual(60);
      expect(stem).toMatch(/^[\p{L}\p{N}\p{M}_-]*$/u);
    }),
    runs,
  );
});

it('canonicalizes a Greenhouse link and rejects lookalikes of every board', async () => {
  await fc.assert(
    fc.property(slug, fc.integer({ min: 1, max: 1_000_000_000 }), (board, job) => {
      const id = String(job);
      const result = recognizeJobLink(
        `  https://boards.greenhouse.io/${board}/jobs/${id}?utm=newsletter#apply  `,
      );
      expect(result).toEqual({
        recognized: true,
        link: {
          provider: 'greenhouse',
          board,
          jobId: id,
          url: `https://job-boards.greenhouse.io/${board}/jobs/${id}`,
        },
      });
      if (!result.recognized) return;
      expect(recognizeJobLink(result.link.url)).toEqual(result);
      expect(
        recognizeJobLink(`https://boards.greenhouse.io/embed/job_app?for=${board}&token=${id}`),
      ).toEqual(result);
      expect(
        recognizeJobLink(
          `https://boards.greenhouse.io/${board}/jobs/${id}?gh_jid=${String(job + 1)}`,
        ).recognized,
      ).toBe(false);
      expect(
        recognizeJobLink(
          `https://boards.greenhouse.io/embed/job_app?for=${board}&for=other&token=${id}`,
        ).recognized,
      ).toBe(false);
      expect(
        recognizeJobLink(`https://boards.greenhouse.io.evil.example/${board}/jobs/${id}`)
          .recognized,
      ).toBe(false);
    }),
    runs,
  );
});

it('reads Ashby boards with a dot or a space and folds the job id', async () => {
  await fc.assert(
    fc.property(
      alnumString(1, 6),
      fc.constantFrom('.', ' '),
      alnumString(1, 6),
      fc.uuid(),
      (left, separator, right, id) => {
        const board = `${left}${separator}${right}`;
        const value = `https://JOBS.ASHBYHQ.COM/${encodeURIComponent(board)}/${id.toUpperCase()}/application`;
        const result = recognizeJobLink(value);
        expect(result).toEqual({
          recognized: true,
          link: {
            provider: 'ashby',
            board,
            jobId: id.toLowerCase(),
            url: `https://jobs.ashbyhq.com/${encodeURIComponent(board)}/${id.toLowerCase()}`,
          },
        });
        if (!result.recognized) return;
        expect(recognizeJobLink(result.link.url)).toEqual(result);
        expect(recognizeJobLink(`${result.link.url}?utm=1`)).toEqual(result);
        expect(
          recognizeJobLink(`https://jobs.ashbyhq.com/${left}..${right}/${id}`).recognized,
        ).toBe(false);
        expect(recognizeJobLink(`https://jobs.ashbyhq.com/.${left}/${id}`).recognized).toBe(false);
        expect(
          recognizeJobLink(`https://jobs.ashbyhq.com/${left}%20%20${right}/${id}`).recognized,
        ).toBe(false);
      },
    ),
    runs,
  );
});

it('canonicalizes Lever links and keeps passwords, ports and dot segments out', async () => {
  await fc.assert(
    fc.property(slug, fc.uuid(), token, (board, id, password) => {
      const result = recognizeJobLink(`https://jobs.lever.co/${board}/${id.toUpperCase()}/apply`);
      expect(result).toEqual({
        recognized: true,
        link: {
          provider: 'lever',
          board,
          jobId: id.toLowerCase(),
          url: `https://jobs.lever.co/${board}/${id.toLowerCase()}`,
        },
      });
      if (!result.recognized) return;
      expect(recognizeJobLink(result.link.url)).toEqual(result);
      const leaked = recognizeJobLink(`https://user:${password}@jobs.lever.co/${board}/${id}`);
      expect(leaked.recognized).toBe(false);
      if (!leaked.recognized) expect(leaked.reason).not.toContain(password);
      expect(recognizeJobLink(`https://jobs.lever.co:443/${board}/${id}`).recognized).toBe(false);
      expect(recognizeJobLink(`http://jobs.lever.co/${board}/${id}`).recognized).toBe(false);
      expect(recognizeJobLink(`https://jobs.lever.co/evil/../${board}/${id}`).recognized).toBe(
        false,
      );
      expect(recognizeJobLink(`https://jobs.lever.co.evil.example/${board}/${id}`).recognized).toBe(
        false,
      );
      expect(recognizeJobLink(`https://jobs.lever.co/${board}%20x/${id}`).recognized).toBe(false);
      expect(recognizeJobLink(`https://jobs.lever.co/${'a'.repeat(2000)}`).recognized).toBe(false);
    }),
    runs,
  );
});

it('drops Comeet office suffixes and never echoes a token', async () => {
  await fc.assert(
    fc.property(
      uid,
      uid,
      alnumString(8, 16),
      fc.boolean(),
      fc.boolean(),
      (company, position, careersToken, office, apply) => {
        fc.pre(company !== position);
        const posted = office ? `${position}-${company}` : position;
        const hosted = `https://www.comeet.com/jobs/northwind/${company}/frontend-engineer/${posted}`;
        expect(recognizeJobLink(hosted)).toEqual({
          recognized: true,
          link: {
            provider: 'comeet',
            board: company,
            jobId: position,
            url: `https://www.comeet.com/jobs/northwind/${company}/frontend-engineer/${position}`,
          },
        });
        const embed = `https://www.comeet.co/jobs/${company}/${posted}${apply ? '/apply' : ''}?token=${careersToken}`;
        const result = recognizeJobLink(embed);
        expect(result).toEqual({
          recognized: true,
          link: {
            provider: 'comeet',
            board: company,
            jobId: position,
            url: `https://www.comeet.co/jobs/${company}/${position}`,
            token: careersToken,
          },
        });
        if (!result.recognized) return;
        expect(result.link.url).not.toContain(careersToken);
        const { token: _token, ...rest } = result.link;
        expect(recognizeJobLink(result.link.url)).toEqual({ recognized: true, link: rest });
        const bad = `zz${careersToken.slice(0, 3)}`;
        const failed = recognizeJobLink(
          `https://www.comeet.co/jobs/${company}/${position}?token=${bad}`,
        );
        expect(failed).toEqual({
          recognized: false,
          reason: 'The Comeet token in this link is not valid.',
        });
      },
    ),
    runs,
  );
});

it('canonicalizes a Workable account link and rejects the short form', async () => {
  await fc.assert(
    fc.property(
      slug,
      fc.string({
        unit: fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'),
        minLength: 8,
        maxLength: 12,
      }),
      (board, code) => {
        const account = board === 'j' ? 'acme' : board;
        const result = recognizeJobLink(`https://apply.workable.com/${account}/j/${code}/apply`);
        expect(result).toEqual({
          recognized: true,
          link: {
            provider: 'workable',
            board: account,
            jobId: code,
            url: `https://apply.workable.com/${account}/j/${code}/`,
          },
        });
        if (result.recognized) expect(recognizeJobLink(result.link.url)).toEqual(result);
        expect(recognizeJobLink(`https://apply.workable.com/j/${code}`).recognized).toBe(false);
      },
    ),
    runs,
  );
});

it('drops typed values, paths and secrets from public browser labels before shortening', async () => {
  await fc.assert(
    fc.property(token, word, (secret, hostLabel) => {
      const host = `${hostLabel}.example`;
      const fill = { kind: 'fill' as const, selector: 'input', value: secret };
      for (const label of [
        browserActionDone(fill, page),
        browserActionAsked(fill, page),
        browserActionPublic(fill, page),
        browserActionAllowed(fill, page, 'auto'),
      ])
        expect(label).not.toContain(secret);
      expect(browserActionSummary(fill, page)).toContain(secret);
      const parts = browserActionParts(
        { kind: 'fill', selector: 'input', value: 'x'.repeat(80) },
        page,
      );
      expect(parts.target).toBe('“City”');
      expect(parts.value!.length).toBeLessThan(80);
      const opened = browserActionDone({
        kind: 'navigate',
        url: `https://${host}/apply?token=${secret}`,
      });
      expect(opened).toBe(`Opened ${host}`);
      expect(opened).not.toContain(secret);
      expect(publicText(`see https://user:${secret}@${host}/apply`)).toBe(`see ${host}`);
      expect(publicText(`see ${host}/${secret}`)).toBe(`see ${host}`);
      expect(publicText('and/or 24/7')).toBe('and/or 24/7');
      expect(publicText(`code ${'a'.repeat(24)} end`)).not.toContain('a'.repeat(24));
      const named: BrowserSnapshot = {
        ...page,
        elements: [{ ref: 'target', tag: 'a', name: `Open https://${host}/${secret} now` }],
      };
      expect(browserActionDone({ kind: 'click', selector: 'a' }, named)).not.toContain(secret);
      const limit = 2 + hostLabel.length;
      const cut = middleTruncate(`${secret}${'x'.repeat(limit)}`, limit);
      expect(cut.length).toBeLessThanOrEqual(limit);
      expect(cut).toContain('…');
    }),
    runs,
  );
});

it('redacts credential shapes and exact secrets, and leaves git -u and -b alone', async () => {
  await fc.assert(
    fc.property(word, alnumString(8, 12), alnumString(16, 16), (padding, body, akiaBody) => {
      fc.pre(!body.toLowerCase().includes('redact'));
      const akia = `AKIA${akiaBody.toUpperCase()}`;
      const jwt = `eyJ${body}.${body}.${body}`;
      const samples = [
        [akia, akia],
        [`sk-${body}${body}`, `sk-${body}${body}`],
        [`ghp_${body}${body}${body}`, `ghp_${body}${body}${body}`],
        [`xoxb-${body}${body}`, `xoxb-${body}${body}`],
        [jwt, jwt],
        [`https://example.com/cb?api_key=${body}&ok=1`, body],
        [`authorization: Bearer ${body}`, body],
        [`-u ada:${body}`, body],
      ] as const;
      for (const [sample, secret] of samples) {
        const redacted = redactCredentials(`note ${sample} end`);
        expect(redacted).not.toContain(secret);
        expect(redacted).toContain('[redacted]');
        expect(redactCredentials(redacted)).toBe(redacted);
      }
      for (const innocent of [
        `${padding} git push -u origin ${padding}`,
        `${padding} git checkout -b ${padding}`,
        `Basic authentication required ${padding}`,
        `Token validation failed ${padding}`,
      ])
        expect(redactCredentials(innocent)).toBe(innocent);
      const secret = `${body}tail`;
      expect(redactValues(`xx${secret}yy`, [body, secret])).toBe('xx[redacted]yy');
      expect(redactValues('abcd', ['ab'])).toBe('abcd');
      const line = `${body}line`;
      expect(redactValues(`has ${line}`, [`${line}\n${'B'.repeat(10)}`])).not.toContain(line);
    }),
    runs,
  );
});

it('keeps activity text bounded, printable and free of a lone surrogate', async () => {
  await fc.assert(
    fc.property(
      fc.integer({ min: 1, max: 24 }),
      alnumString(16, 16),
      word,
      (max, akiaBody, name) => {
        const text = `😀${name} AKIA${akiaBody.toUpperCase()} \u0007`;
        const line = activityLine(text, max);
        expect(activityLine(1, max)).toBeUndefined();
        if (line) {
          expect(line.length).toBeLessThanOrEqual(max);
          expect(line).not.toContain('AKIA');
          expect(line).not.toContain('\u0007');
          expect(loneSurrogate(line)).toBe(false);
        }
        const clipped = clipText(text, max);
        expect(loneSurrogate(clipped)).toBe(false);
        if (text.length <= max) expect(clipped).toBe(text);
        else expect(clipped.endsWith('…')).toBe(true);
      },
    ),
    runs,
  );
});

it('treats form identity as the requirements, in any stored key order', async () => {
  expect(formChoiceIsCurrent({} as Card)).toBe(true);
  expect(formChoiceIsCurrent({ url: 'https://jobs.example.com/job' } as Card)).toBe(false);
  expect(
    formChoiceIsCurrent({
      applicationContext: { form: { status: 'manual' } },
      formAssessments: [],
    } as unknown as Card),
  ).toBe(true);
  await fc.assert(
    fc.property(word, word, fc.boolean(), (label, note, required) => {
      const field = {
        label,
        type: 'text',
        required,
        visible: true,
        disabled: false,
        accept: '',
        options: [] as string[],
        assessed: true,
        condition: '',
        missingAnswer: note,
      };
      const form = {
        status: 'inspected' as const,
        url: 'https://jobs.example.com/apply',
        fields: [field],
        blockers: [] as string[],
        uninspected: [] as string[],
      };
      const reversed = reverseKeys({ ...form, fields: [reverseKeys(field)] });
      expect(JSON.stringify(form)).not.toBe(JSON.stringify(reversed));
      const parsed = extractedJobSchema.shape.form.parse(form);
      expect(JSON.stringify(parsed)).toBe(
        JSON.stringify(extractedJobSchema.shape.form.parse(reversed)),
      );
      expect(formRequirementKey(form)).toBe(formRequirementKey(reversed));
      expect(formRequirementKey(form)).toBe(
        formRequirementKey({ ...form, fields: [{ ...field, missingAnswer: `${note} more` }] }),
      );
      expect(formRequirementKey(form)).not.toBe(
        formRequirementKey({ ...form, fields: [{ ...field, required: !required }] }),
      );
      const assessment = {
        id: 'form-1',
        cardId: 'card-1',
        roleId: 'writer',
        runId: 'run-1',
        page: { url: form.url, title: 'Apply', text: '', digest: 'digest' },
        fields: [{ ...field, selector: '#city' }],
        blockers: [],
        uninspected: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      };
      const adopted = inspectedFormRequirements(assessment);
      const card = {
        url: 'https://jobs.example.com/job',
        applicationContext: { form: reverseKeys(adopted) },
        formAssessments: [assessment],
      } as unknown as Card;
      expect(formChoiceIsCurrent(card)).toBe(true);
      expect(
        formChoiceIsCurrent({
          ...card,
          formAssessments: [
            {
              ...assessment,
              fields: [{ ...assessment.fields[0]!, missingAnswer: `${note} more` }],
            },
          ],
        }),
      ).toBe(true);
      expect(
        formChoiceIsCurrent({
          ...card,
          formAssessments: [
            { ...assessment, fields: [{ ...assessment.fields[0]!, required: !required }] },
          ],
        }),
      ).toBe(false);
    }),
    runs,
  );
});

it('keeps every lifecycle edge inside its table, and submission behind approval', () => {
  for (const lifecycle of lifecycles) {
    for (const start of lifecycle.initial) expect(lifecycle.states).toContain(start);
    for (const status of lifecycle.states) {
      expect(lifecycle.canStart(status)).toBe(lifecycle.initial.includes(status));
      expect(lifecycle.isFinal(status)).toBe(lifecycle.next(status).length === 0);
      for (const target of lifecycle.graph[status] ?? [])
        expect(lifecycle.states).toContain(target);
    }
    const seen = new Set<string>(lifecycle.initial);
    const queue = [...lifecycle.initial];
    while (queue.length) {
      const current = queue.pop()!;
      for (const target of lifecycle.graph[current] ?? []) {
        if (seen.has(target)) continue;
        seen.add(target);
        queue.push(target);
      }
    }
    expect(lifecycle.states.filter((status) => !seen.has(status))).toEqual([]);
    for (const members of Object.values(lifecycle.groups))
      for (const status of members) expect(lifecycle.states).toContain(status);
    for (const from of lifecycle.states)
      for (const to of lifecycle.states) {
        const allowed = from === to || (lifecycle.graph[from] ?? []).includes(to);
        expect(lifecycle.can(from, to)).toBe(allowed);
        if (allowed) expect(() => lifecycle.assert(from, to)).not.toThrow();
        else expect(() => lifecycle.assert(from, to)).toThrow();
      }
  }
  expect(states.filter((from) => transitions[from].includes('submitted'))).toEqual([
    'awaiting_approval',
  ]);
  expect(reaches('lead', 'submitted')).toBe(true);
  expect(reaches('lead', 'submitted', 'awaiting_approval')).toBe(false);
  expect(reaches('rejected', 'submitted')).toBe(false);
  expect(reaches('withdrawn', 'offer')).toBe(false);
  expect(reaches('ghosted', 'screening')).toBe(true);
  expect(reaches('ghosted', 'submitted')).toBe(false);
  for (const from of states) {
    const rework = reworkTransitions[from] ?? [];
    const crew = crewTransitions(from);
    expect(new Set(crew).size).toBe(crew.length);
    for (const to of transitions[from]) expect(crew).toContain(to);
    for (const to of rework) {
      expect(to === 'drafting' || to === 'in_review').toBe(true);
      expect(crew).toContain(to);
    }
  }
});

it('keeps imported dates in order and preserves the submission time', async () => {
  const now = Date.parse('2026-06-01T00:00:00.000Z');
  await fc.assert(
    fc.property(
      fc.constantFrom(
        'submitted',
        'screening',
        'interviewing',
        'offer',
        'rejected',
        'withdrawn',
        'ghosted',
      ),
      fc.integer({ min: 1, max: 400 }),
      fc.integer({ min: 1, max: 400 }),
      fc.integer({ min: 2, max: 9 }),
      word,
      fc.array(word, { minLength: 0, maxLength: 12 }),
      (state, left, right, attempt, title, tags) => {
        const earlier = day(now, Math.max(left, right));
        const later = day(now, Math.min(left, right));
        const forward = planImportRow(
          application({ state, submittedAt: earlier, statusAt: later }),
          now,
        );
        expect(forward.submittedAt).toBe(earlier);
        expect(Date.parse(forward.effectiveAt)).toBe(Date.parse(later));
        expect(forward.steps.map((step) => Date.parse(step.at))).toEqual(
          [...forward.steps.map((step) => Date.parse(step.at))].sort((a, b) => a - b),
        );
        if (forward.steps.length) expect(forward.steps.at(-1)!.at).toBe(forward.effectiveAt);
        const backward = planImportRow(
          application({ state, submittedAt: later, statusAt: earlier }),
          now,
        );
        expect(backward.submittedAt).toBe(later);
        expect(Date.parse(backward.effectiveAt)).toBe(Date.parse(later));
        expect(() =>
          planImportRow(
            application({ submittedAt: new Date(now + 86_400_000).toISOString() }),
            now,
          ),
        ).toThrow(/future/);
        expect(() =>
          planImportRow(application({ state: 'lead', submittedAt: earlier }), now),
        ).toThrow(/before submission/);
        const drafted = planImportRow(application({ state: 'draft' }), now);
        expect(drafted.state).toBe('lead');
        expect(drafted.warnings.some((warning) => warning.includes('draft'))).toBe(true);
        const named = planImportRow(
          application({
            state: 'lead',
            title: title.repeat(8),
            attempt,
            tags: ['x'.repeat(50), ...tags, ...tags.map((tag) => tag.toUpperCase())],
            lessons: `${'😀'.repeat(700)}${title}`,
          }),
          now,
        );
        expect(named.input.title.endsWith(` (try ${attempt})`)).toBe(true);
        expect(named.input.title.length).toBeLessThanOrEqual(160);
        expect(named.input.tags.length).toBeLessThanOrEqual(importLimits.tags);
        expect(named.input.tags[0]).toBe('x'.repeat(importLimits.tagLength));
        const folded = named.input.tags.map((tag) => tag.toLowerCase());
        expect(new Set(folded).size).toBe(folded.length);
        for (const tag of named.input.tags)
          expect(tag.length).toBeLessThanOrEqual(importLimits.tagLength);
        for (const note of named.lessons) {
          expect(note.length).toBeLessThanOrEqual(lessonLimits.length);
          expect(loneSurrogate(note)).toBe(false);
        }
      },
    ),
    runs,
  );
});

it('keeps operational log correlation and drops every other field', async () => {
  await fc.assert(
    fc.property(
      token,
      hex(32),
      hex(16),
      fc.uuid(),
      fc.integer({ min: 100, max: 699 }),
      fc.constantFrom(
        'packet_export_requested',
        'packet_exported',
        'workflow_started',
        'drop_database',
      ),
      fc.constantFrom(
        { name: 'AbortError', category: 'aborted' as const },
        { name: 'TimeoutError', category: 'timeout' as const },
        { name: 'ZodError', category: 'validation' as const },
        { name: 'SyntaxError', category: 'validation' as const },
      ),
      (secret, traceId, spanId, sessionId, status, operation, kind) => {
        const log = sanitizeOperationalLog({
          code: 'http_request_failed',
          area: 'http',
          http_status: status,
          operation,
          message: secret,
          traceId,
          spanId,
          sessionId,
          stack: secret,
        });
        expect(log).not.toBeNull();
        expect(JSON.stringify(log)).not.toContain(secret);
        expect(log?.traceId).toBe(traceId);
        expect(log?.spanId).toBe(spanId);
        expect(log?.sessionId).toBe(sessionId);
        if (status >= 400 && status <= 599) expect(log?.http_status).toBe(status);
        else expect(log?.http_status).toBeUndefined();
        if (operation === 'drop_database') expect(log?.operation).toBeUndefined();
        else expect(log?.operation).toBe(operation);
        expect(sanitizeOperationalLog({ code: 'http_request_failed', area: 'daemon' })).toBeNull();
        expect(sanitizeLogCorrelation({ spanId, traceId: '0'.repeat(32) })).toEqual({});
        expect(sanitizeLogCorrelation({ sessionId: secret }).sessionId).toBeUndefined();
        const violation = sanitizeOperationalLog({
          code: 'daemon_lifecycle_violation',
          area: 'daemon',
          lifecycle: 'Job',
          from_status: 'lead',
          to_status: 'submitted',
          message: secret,
        });
        expect(violation).toMatchObject({
          lifecycle: 'Job',
          from_status: 'lead',
          to_status: 'submitted',
        });
        expect(JSON.stringify(violation)).not.toContain(secret);
        expect(
          sanitizeOperationalLog({
            code: 'daemon_lifecycle_violation',
            area: 'daemon',
            lifecycle: 'Job',
            from_status: 'not-a-status',
            to_status: 'submitted',
          }),
        ).toBeNull();
        const error = new Error(secret);
        error.name = kind.name;
        expect(failureCategory(error)).toBe(kind.category);
        expect(JSON.stringify(failureDetails(error))).not.toContain(secret);
        expect(failureCategory(secret)).toBe('other');
        const exited = new Error('Runtime exited with code 7.');
        expect(failureCategory(exited)).toBe('process_exit');
        expect(failureDetails(Object.assign(exited, { exitCode: 7, signal: 'SIGTERM' }))).toEqual({
          failure_category: 'process_exit',
          runtime_exit_code: 7,
          runtime_exit_signal: 'SIGTERM',
        });
        expect(
          failureDetails(
            Object.assign(new Error('Runtime exited with code 7.'), {
              exitCode: -1,
              signal: 'SIGFAKE',
            }),
          ),
        ).toEqual({ failure_category: 'process_exit' });
      },
    ),
    runs,
  );
});
