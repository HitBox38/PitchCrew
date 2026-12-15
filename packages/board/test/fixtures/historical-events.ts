// Raw history, written by hand from the shapes that shipped at each version. These objects must
// not be built from the current zod schemas: they model what old workspaces already contain.
export interface RawHistoricalEvent {
  id: 0;
  version: number;
  kind: string;
  entityId: string;
  actor: string;
  message: string;
  createdAt: string;
  data: Record<string, unknown>;
}

const at = (minute: number) => new Date(Date.UTC(2026, 8, 1, 9, minute)).toISOString();
const event = (
  version: number,
  kind: string,
  actor: string,
  message: string,
  minute: number,
  data: Record<string, unknown> & { id: string },
): RawHistoricalEvent => ({
  id: 0,
  version,
  kind,
  entityId: data.id,
  actor,
  message,
  createdAt: at(minute),
  data,
});

const role = (id: string, name: string, description: string, capabilities?: object) => ({
  id,
  name,
  description,
  runtime: 'demo',
  model: '',
  enabled: true,
  instructions: `${name} follows the shared job-search rules.`,
  ...(capabilities ? { capabilities } : {}),
});
const card = (
  id: string,
  company: string,
  state: string,
  owner: string | null,
  packet: object | null,
) => ({
  id,
  company,
  title: 'Platform Engineer',
  location: 'Remote',
  url: '',
  salary: '',
  description: `${company} is hiring a platform engineer.`,
  tags: ['legacy'],
  state,
  fit: state === 'lead' ? null : 82,
  owner,
  packet,
  feedback: [],
  createdAt: at(10),
  updatedAt: at(12),
  sample: false,
});
const packet = {
  resume: '# Pat Example\n\nBuilt internal tooling at Fictional Works.',
  coverLetter: 'Dear team,\n\nI would like to join Northwind Test.',
  formAnswers: '',
  note: 'Ready for approval.',
  claims: [
    {
      claim: 'Built internal tooling',
      source: 'work-history.md',
      quote: 'Built internal tooling at Fictional Works.',
    },
  ],
};

/** Version 2 workspace: cards, roles, a chat run, messages, a task and one consumed approval. */
export const versionTwoEvents: RawHistoricalEvent[] = [
  event(
    2,
    'role',
    'user',
    'Seeded Scout',
    1,
    role('scout', 'Scout', 'Evaluates leads.', {
      messageAgents: true,
      invokeAgents: true,
      manageWorkflow: true,
    }),
  ),
  event(
    2,
    'role',
    'user',
    'Seeded Writer',
    2,
    role('writer', 'Writer', 'Drafts packets.', {
      messageAgents: true,
      invokeAgents: false,
      manageWorkflow: false,
    }),
  ),
  event(2, 'role', 'user', 'Seeded Reviewer', 3, role('reviewer', 'Reviewer', 'Reviews packets.')),
  event(
    2,
    'card',
    'user',
    'Added a lead',
    4,
    card('historic-card-lead', 'Northwind Test', 'lead', null, null),
  ),
  event(
    2,
    'card',
    'user',
    'Added a lead',
    5,
    card('historic-card-agreed', 'Contoso Fiction', 'lead', null, null),
  ),
  event(
    2,
    'card',
    'writer',
    'Drafted a packet',
    6,
    card('historic-card-agreed', 'Contoso Fiction', 'drafting', 'writer', packet),
  ),
  event(
    2,
    'card',
    'reviewer',
    'Agreed the packet',
    7,
    card('historic-card-agreed', 'Contoso Fiction', 'agreed', null, packet),
  ),
  event(2, 'run', 'scout', 'Started chat', 8, {
    id: 'historic-run-chat',
    cardId: null,
    roleId: 'scout',
    runtime: 'demo',
    status: 'running',
    message: 'Started chat',
    startedAt: at(20),
    finishedAt: null,
    mode: 'chat',
    rootRunId: 'historic-run-chat',
    taskId: 'historic-task',
    threadId: 'scout',
  }),
  event(2, 'run', 'scout', 'Finished chat', 9, {
    id: 'historic-run-chat',
    cardId: null,
    roleId: 'scout',
    runtime: 'demo',
    status: 'completed',
    message: 'Finished chat',
    startedAt: at(20),
    finishedAt: at(21),
    mode: 'chat',
    rootRunId: 'historic-run-chat',
    taskId: 'historic-task',
    threadId: 'scout',
  }),
  event(2, 'message', 'user', 'Sent a message', 10, {
    id: 'historic-message-scout',
    threadId: 'scout',
    from: 'user',
    to: 'scout',
    content: 'Which lead looks strongest?',
    cardId: null,
    runId: null,
    createdAt: at(19),
  }),
  event(2, 'message', 'scout', 'Replied', 11, {
    id: 'historic-message-crew',
    threadId: 'crew',
    from: 'scout',
    to: 'crew',
    content: 'Northwind Test is worth a closer look.',
    cardId: 'historic-card-lead',
    runId: 'historic-run-chat',
    createdAt: at(21),
  }),
  event(2, 'task', 'scout', 'Queued task', 12, {
    id: 'historic-task',
    parentRunId: 'historic-run-chat',
    rootRunId: 'historic-run-chat',
    roleId: 'scout',
    cardId: null,
    mode: 'chat',
    trigger: 'message',
    threadId: 'scout',
    content: 'Which lead looks strongest?',
    status: 'queued',
    runId: null,
    error: '',
    createdAt: at(19),
  }),
  event(2, 'task', 'scout', 'Finished task', 13, {
    id: 'historic-task',
    parentRunId: 'historic-run-chat',
    rootRunId: 'historic-run-chat',
    roleId: 'scout',
    cardId: null,
    mode: 'chat',
    trigger: 'message',
    threadId: 'scout',
    content: 'Which lead looks strongest?',
    status: 'completed',
    runId: 'historic-run-chat',
    error: '',
    createdAt: at(19),
  }),
  event(2, 'approval', 'user', 'Requested export', 14, {
    id: 'historic-approval',
    cardId: 'historic-card-agreed',
    action: 'export_packet',
    digest: 'a'.repeat(64),
    packet,
    status: 'pending',
    createdAt: at(22),
    decidedAt: null,
  }),
  event(2, 'approval', 'user', 'Consumed export approval', 15, {
    id: 'historic-approval',
    cardId: 'historic-card-agreed',
    action: 'export_packet',
    digest: 'a'.repeat(64),
    packet,
    status: 'consumed',
    createdAt: at(22),
    decidedAt: at(23),
    exportDirectory: 'exports/historic-card-agreed',
  }),
];

/**
 * One version 8 routine, one version 14 message with attachment metadata, and version 38 browser
 * permissions from before the Accept edits, Auto and Full access modes: a Scout defaulting to
 * Autonomous preparation and an automatic preparation record with no approving mode.
 */
export const laterEvents: RawHistoricalEvent[] = [
  event(38, 'role', 'user', 'Updated role', 32, {
    ...role('scout', 'Scout', 'Evaluates leads.', { computerUse: true }),
    browserMode: 'autonomous',
  }),
  event(
    38,
    'computer_approval',
    'system',
    'Allowed browser preparation under user-granted task site permission',
    33,
    {
      id: 'historic-browser-preparation',
      runId: 'historic-browser-run',
      roleId: 'scout',
      cardId: null,
      action: { kind: 'navigate', url: 'https://jobs.lever.co/northwind-test' },
      reason: 'Open the fictional board.',
      automatic: true,
      page: {
        url: 'https://jobs.lever.co/northwind-test',
        title: 'Northwind Test jobs',
        text: 'Open roles',
        screenshot: '',
        digest: 'c'.repeat(64),
      },
      digest: 'd'.repeat(64),
      status: 'consumed',
      error: '',
      createdAt: at(33),
      decidedAt: at(33),
    },
  ),
  event(8, 'routine', 'user', 'Saved routine', 30, {
    id: 'historic-routine',
    name: 'Weekly lead check',
    roleId: 'scout',
    content: 'Review the newest leads.',
    cardId: null,
    startAt: '2099-01-05T09:00:00.000Z',
    timezone: 'UTC',
    cron: null,
    intervalMinutes: 10080,
    maxRuns: null,
    endsAt: null,
    enabled: true,
    createdBy: 'user',
    updatedBy: 'user',
    createdAt: at(30),
    updatedAt: at(30),
    deletedAt: null,
    runCount: 0,
    nextRunAt: '2099-01-05T09:00:00.000Z',
    lastRunId: null,
    lastScheduledAt: null,
    error: '',
  }),
  event(14, 'message', 'user', 'Sent a message with a file', 31, {
    id: 'historic-message-attachment',
    threadId: 'writer',
    from: 'user',
    to: 'writer',
    content: 'Please use the attached notes.',
    cardId: null,
    runId: null,
    createdAt: at(31),
    notification: 'message',
    attachments: [
      {
        id: 'historic-attachment',
        name: 'notes.txt',
        mimeType: 'text/plain',
        size: 24,
        sha256: 'b'.repeat(64),
      },
    ],
  }),
];

export const version46RoutineRun = event(
  46,
  'run',
  'scout',
  'Ran a routine from the Run button',
  34,
  {
    id: 'historic-manual-routine-run',
    cardId: null,
    roleId: 'scout',
    runtime: 'demo',
    status: 'completed',
    message: 'Finished routine',
    startedAt: at(33),
    finishedAt: at(34),
    mode: 'chat',
    rootRunId: 'historic-manual-routine-run',
    taskId: 'historic-manual-routine-task',
    threadId: 'scout',
    routineId: 'historic-routine',
    manualRoutine: true,
  },
);

/** One fictional card event at each inline version; from version 2 on, each holds a packet. */
export const inlineVersionedEvents: RawHistoricalEvent[] = Array.from({ length: 44 }, (_, index) =>
  event(
    index + 1,
    'card',
    'writer',
    'Saved a versioned card',
    40,
    card(
      `versioned-card-${index + 1}`,
      'Versioned Test',
      'drafting',
      'writer',
      index ? { ...packet, note: `Saved at version ${index + 1}.` } : null,
    ),
  ),
);

export const versionedEvents = [
  ...inlineVersionedEvents,
  ...[45, 46].map((version) =>
    event(version, 'card', 'user', 'Added a lead', 40, {
      ...card(`versioned-card-${version}`, 'Versioned Test', 'lead', null, null),
      sourceRevision: 'e'.repeat(64),
    }),
  ),
  // Version 47 saved PDF style and paper, without the font version 48 adds.
  event(47, 'card', 'user', 'Saved PDF style for this job', 40, {
    ...card('versioned-card-47', 'Versioned Test', 'lead', null, null),
    sourceRevision: 'e'.repeat(64),
    documentStyle: { style: 'roomy', paper: 'a4' },
  }),
  // Version 48 still carries source revisions before the handoff fields added in 49.
  event(48, 'card', 'user', 'Added a lead', 40, {
    ...card('versioned-card-48', 'Versioned Test', 'lead', null, null),
    sourceRevision: 'e'.repeat(64),
  }),
  event(49, 'card', 'user', 'Added a lead', 40, {
    ...card('versioned-card-49', 'Versioned Test', 'lead', null, null),
    sourceRevision: 'e'.repeat(64),
  }),
  event(50, 'card', 'user', 'Added a lead', 40, {
    ...card('versioned-card-50', 'Versioned Test', 'lead', null, null),
    sourceRevision: 'e'.repeat(64),
  }),
  event(51, 'card', 'user', 'Added a lead', 40, {
    ...card('versioned-card-51', 'Versioned Test', 'lead', null, null),
    sourceRevision: 'e'.repeat(64),
  }),
  event(52, 'card', 'writer', 'Drafted application packet', 40, {
    ...card('versioned-card-52', 'Versioned Test', 'drafting', 'writer', packet),
    sourceRevision: 'e'.repeat(64),
  }),
  event(53, 'card', 'writer', 'Drafted application packet', 41, {
    ...card('versioned-card-53', 'Versioned Test', 'drafting', 'writer', packet),
    packetSkills: [{ id: 'fictional-skill', delivery: 'automatic' }],
  }),
];
