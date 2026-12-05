import {
  type AgentTask,
  type BoardEvent,
  type Card,
  deliveryLifecycle,
  type ChatRequest,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import {
  BoardStorageError,
  blobRefSql,
  decodeStoredEvent,
  fixedRead,
  type BlobCache,
  type Board,
} from '@pitchcrew/board';
import { workspaceEntities } from './workspace-entities.ts';
import type { Frozen } from './frozen.ts';

const workspaceCard = `json_set(json_remove(json,'$.sourceHtml'), '$.description','')`;
const latestAssessment = `json_extract(json,'$.formAssessments[#-1]')`;
const cardColumn = (deferDetails: boolean) =>
  deferDetails
    ? `CASE WHEN json_array_length(json,'$.formAssessments') > 0
    THEN json_set(${workspaceCard}, '$.formAssessments', json_array(json_set(json_remove(${latestAssessment},
      '$.page.controls','$.page.diagnostics','$.page.elements','$.page.uninspected'), '$.page.text','')))
    ELSE ${workspaceCard} END`
    : workspaceCard;

/** Large source documents and saved turn bodies are fetched only by their open views. */
export const workspaceCards = (board: Board, deferDetails = false): Card[] =>
  (
    board.db
      .prepare(`SELECT ${cardColumn(deferDetails)} AS json
    FROM entities WHERE kind='card' ORDER BY rowid`)
      .all() as { json: string }[]
  ).map((row) => JSON.parse(row.json) as Card);

const changedCards = fixedRead(`SELECT DISTINCT json_extract(json,'$.entityId') AS id FROM events
  WHERE id > ? AND id <= ? AND json_extract(json,'$.kind') = 'card'`);
// The key columns precede `json`, so this reads no job document.
const cardOrder = fixedRead(`SELECT id FROM entities WHERE kind='card' ORDER BY rowid`);
const cardReaders = [false, true].map((deferDetails) =>
  fixedRead(`SELECT id, ${cardColumn(deferDetails)} AS json FROM entities
    WHERE kind='card' AND id IN (SELECT value FROM json_each(?))`),
);

/**
 * `workspaceCards` after the job events in (`from`, `to`], from `previous` (read at `from`): only the
 * jobs those events recorded are read again, and every other job keeps its object. `undefined`
 * asks for a full read.
 */
export const patchWorkspaceCards = (
  board: Board,
  deferDetails: boolean,
  previous: readonly Frozen<Card>[],
  from: number,
  to: number,
): Frozen<Card>[] | undefined => {
  // shortcut: a long gap is read in full, since listing its job events scans every event in it.
  if (to - from > 256) return;
  const ids = (changedCards(board.db).all(from, to) as { id: string }[]).map(({ id }) => id);
  const read = cardReaders[Number(deferDetails)]!(board.db).all(JSON.stringify(ids)) as {
    id: string;
    json: string;
  }[];
  const fresh = new Map(read.map((row) => [row.id, JSON.parse(row.json) as Card]));
  const kept = new Map(previous.map((card) => [card.id, card]));
  const cards: Frozen<Card>[] = [];
  for (const { id } of cardOrder(board.db).all() as { id: string }[]) {
    const card = fresh.get(id) ?? kept.get(id);
    // A job changed without a job event (a projection rebuild): read everything again.
    if (!card) return;
    cards.push(card);
  }
  return cards;
};
/** Runs keep only the effective model/reasoning from their configuration snapshot. */
export const compactRunColumns = `json_extract(json,'$.configuration.role.model') AS model,
    json_extract(json,'$.configuration.role.reasoning') AS reasoning`;
export interface CompactRunRow {
  json: string;
  model: string | null;
  reasoning: Run['reasoning'] | null;
}
export const compactRunRow = ({ json, model, reasoning }: CompactRunRow): Run => ({
  ...(JSON.parse(json) as Run),
  ...(model ? { model } : {}),
  ...(reasoning ? { reasoning } : {}),
});
const runDetails = [
  'configuration',
  'activity',
  'inputPacketDigest',
  'outputPacketDigest',
  'profileDigest',
  'contextRevision',
  'writingGuide',
  'writingCorrectionId',
  'documentRepair',
  'memoryIds',
  'deepReviewSelection',
  'reviewSubagentId',
  'reviewBudgetRequest',
  'reviewStage',
];
const withoutRunDetails = (path: '$' | '$.data', deferDetails: boolean, column = 'json') =>
  `json_remove(${column}, ${(deferDetails ? runDetails : runDetails.slice(0, 2))
    .map((field) => `'${path}.${field}'`)
    .join(',')})`;
const workspaceRunReader = (deferDetails: boolean) =>
  workspaceEntities<CompactRunRow & { id: string }, Run>(
    'run',
    `SELECT id, ${withoutRunDetails('$', deferDetails)} AS json,
    ${compactRunColumns} FROM entities WHERE kind='run'`,
    compactRunRow,
  );
const readRuns = workspaceRunReader(false);
const readRunsWithoutDetails = workspaceRunReader(true);
export const workspaceRuns = (board: Board, deferDetails = false): readonly Frozen<Run>[] =>
  (deferDetails ? readRunsWithoutDetails : readRuns)(board);

const blankPacketBodies = (event: BoardEvent): BoardEvent => {
  const card = event.data as Card;
  if (!card.packet || typeof card.packet !== 'object') return event;
  return {
    ...event,
    data: {
      ...card,
      packet: { ...card.packet, coverLetter: '', formAnswers: '', note: '', claims: [] },
    } as unknown as Card,
  };
};

/**
 * Recent activity keeps the event envelope and milestones; large source and turn bodies live in
 * detail views. Run and card sub-documents may be stored as blobs: the SQL never reads inside a
 * card's packet or assessments, and a run's model comes from its stored role: only a run whose
 * role is exactly a marker (`isBlobRef`, shared as `blobRefSql`) on a blob-format board joins its
 * stored data; an inline board's marker-shaped role stays inline.
 */
export const workspaceEvents = (board: Board, deferDetails = false): BoardEvent[] => {
  // Deferred: whole assessments and brief stay out; packet bodies are blanked after decoding.
  const card = deferDetails
    ? `json_set(json_remove(e.json,'$.data.sourceHtml','$.data.formAssessments',
    '$.data.applicationContext'), '$.data.description','')`
    : `json_set(json_remove(e.json,'$.data.sourceHtml'),'$.data.description','')`;
  const roleField = (field: 'model' | 'reasoning') =>
    `coalesce(nullif(json_extract(e.json,'$.data.configuration.role.${field}'),''),
      nullif(json_extract(role.json,'$.${field}'),''), json_extract(e.json,'$.data.${field}'))`;
  const compactBodies = `WHEN json_extract(e.json,'$.kind') IN ('task','message','chat_request')
    THEN json_set(e.json,'$.data.content','')
    WHEN json_extract(e.json,'$.kind')='user_input'
    THEN json_set(e.json,'$.data.continuationNotes','')`;
  const rows = board.db
    .prepare(
      `SELECT e.id, CASE
         WHEN json_extract(e.json,'$.kind')='card' THEN ${card}
         WHEN json_extract(e.json,'$.kind')='run'
           THEN json_patch(${withoutRunDetails('$.data', deferDetails, 'e.json')},
             json_object('data',json_object('model',${roleField('model')},'reasoning',${roleField('reasoning')})))
         WHEN json_extract(e.json,'$.kind') IN ('deep_review','review_subagent')
           THEN json_remove(e.json,'$.data.originalResume','$.data.finalResume','$.data.before','$.data.after','$.data.assessment')
         WHEN json_extract(e.json,'$.kind')='approval'
           THEN json_remove(e.json,'$.data.artifacts','$.data.packet','$.data.documentVerification')
         WHEN json_extract(e.json,'$.kind')='computer_approval'
           THEN json_remove(e.json,'$.data.page','$.data.uploadContent','$.data.uploadPreview')
         ${deferDetails ? compactBodies : ''}
         ELSE e.json END AS json,
         e.roleDigest IS NOT NULL AND role.digest IS NULL AS missingRole
       FROM (SELECT id, json, CASE WHEN ${board.format ? 1 : 0} AND json_extract(json,'$.kind')='run'
           AND ${blobRefSql('events.json', '$.data.configuration.role')}
           THEN json_extract(json,'$.data.configuration.role.blob') END AS roleDigest
         FROM events ORDER BY id DESC LIMIT 100) e
       LEFT JOIN blobs role ON role.digest = e.roleDigest
       ORDER BY e.id DESC`,
    )
    .all() as { id: number; json: string; missingRole: number | null }[];
  const cache: BlobCache = new Map();
  return rows.map((row) => {
    if (row.missingRole)
      throw new BoardStorageError(
        `The board is missing the stored data for event ${row.id} at data.configuration.role.`,
      );
    const event = decodeStoredEvent(board, row, cache);
    return deferDetails && event.kind === 'card' ? blankPacketBodies(event) : event;
  });
};

/** Retryable work and the subtask rows on delegation cards still need their instructions. */
export const workspaceTasks = (board: Board): AgentTask[] =>
  (
    board.db
      .prepare(`SELECT CASE WHEN json_extract(json,'$.status') IN ('completed','cancelled')
        AND json_extract(json,'$.roundId') IS NULL
        AND json_extract(json,'$.content') <> ''
        THEN json_set(json,'$.content','','$.contentDeferred',json('true')) ELSE json END AS json
        FROM entities WHERE kind='task' ORDER BY rowid`)
      .all() as { json: string }[]
  ).map(({ json }) => JSON.parse(json) as AgentTask);

/** Continuation instructions belong to the resumed agent, not the question UI. */
export const workspaceUserInputs = (board: Board): UserInputRequest[] =>
  (
    board.db
      .prepare(`SELECT json_set(json,'$.continuationNotes','') AS json
        FROM entities WHERE kind='user_input' ORDER BY rowid`)
      .all() as { json: string }[]
  ).map(({ json }) => JSON.parse(json) as UserInputRequest);

/**
 * Settled requests (every delivery completed or cancelled) keep identity, order and delivery
 * outcomes; the UI reads request text only while a delivery is still pending.
 */
export const workspaceChatRequests = (board: Board): ChatRequest[] => {
  const done = deliveryLifecycle.groups.done;
  return (
    (
      board.db
        // `entities.json` is qualified because json_each has its own hidden `json` column.
        .prepare(`SELECT CASE WHEN EXISTS (SELECT 1 FROM json_each(entities.json,'$.deliveries') d
        WHERE json_extract(d.value,'$.status') NOT IN (${done.map(() => '?').join(',')}))
      THEN json
      ELSE json_set(json_remove(json,'$.references'),
        '$.content','','$.attachments',json('[]'),'$.compact',json('true')) END AS json
    FROM entities WHERE kind='chat_request' ORDER BY rowid`)
        .all(...done) as { json: string }[]
    ).map((row) => JSON.parse(row.json) as ChatRequest)
  );
};
