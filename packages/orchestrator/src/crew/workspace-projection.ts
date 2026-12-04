import {
  decodeEvent,
  type AgentTask,
  type BoardEvent,
  type Card,
  deliveryLifecycle,
  type ChatRequest,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import { fixedRead, type Board } from '@pitchcrew/board';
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
const withoutRunDetails = (path: '$' | '$.data', deferDetails: boolean) =>
  `json_remove(json, ${(deferDetails ? runDetails : runDetails.slice(0, 2))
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

/** Recent activity keeps the event envelope and milestones; large source and turn bodies live in detail views. */
export const workspaceEvents = (board: Board, deferDetails = false): BoardEvent[] => {
  const card = `json_set(json_remove(json,'$.data.sourceHtml','$.data.formAssessments',
    '$.data.applicationContext'), '$.data.description','')`;
  const compactCard = `CASE WHEN json_type(json,'$.data.packet')='object'
    THEN json_set(${card}, '$.data.packet.coverLetter','', '$.data.packet.formAnswers','',
      '$.data.packet.note','', '$.data.packet.claims',json('[]'))
    ELSE ${card} END`;
  const compactBodies = `WHEN json_extract(json,'$.kind') IN ('task','message','chat_request')
    THEN json_set(json,'$.data.content','')
    WHEN json_extract(json,'$.kind')='user_input'
    THEN json_set(json,'$.data.continuationNotes','')`;
  const rows = board.db
    .prepare(
      `SELECT id, CASE
         WHEN json_extract(json,'$.kind')='card'
           THEN ${deferDetails ? compactCard : "json_set(json_remove(json,'$.data.sourceHtml'),'$.data.description','')"}
         WHEN json_extract(json,'$.kind')='run'
           THEN json_patch(${withoutRunDetails('$.data', deferDetails)},
             json_object('data',json_object(
               'model',coalesce(nullif(json_extract(json,'$.data.configuration.role.model'),''),json_extract(json,'$.data.model')),
               'reasoning',coalesce(nullif(json_extract(json,'$.data.configuration.role.reasoning'),''),json_extract(json,'$.data.reasoning')))))
         WHEN json_extract(json,'$.kind') IN ('deep_review','review_subagent')
           THEN json_remove(json,'$.data.originalResume','$.data.finalResume','$.data.before','$.data.after','$.data.assessment')
         WHEN json_extract(json,'$.kind')='approval'
           THEN json_remove(json,'$.data.artifacts','$.data.packet','$.data.documentVerification')
         WHEN json_extract(json,'$.kind')='computer_approval'
           THEN json_remove(json,'$.data.page','$.data.uploadContent','$.data.uploadPreview')
         ${deferDetails ? compactBodies : ''}
         ELSE json END AS json FROM events ORDER BY id DESC LIMIT 100`,
    )
    .all() as { id: number; json: string }[];
  return rows.map((row) => ({ ...decodeEvent(row.json), id: row.id }));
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
