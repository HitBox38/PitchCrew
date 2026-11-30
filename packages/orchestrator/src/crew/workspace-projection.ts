import {
  computerApprovalLifecycle,
  decodeEvent,
  type AgentTask,
  type Approval,
  type BoardEvent,
  type Card,
  type ComputerApproval,
  deliveryLifecycle,
  type ChatRequest,
  type Run,
  type UserInputRequest,
} from '@pitchcrew/core';
import type { Board } from '@pitchcrew/board';

// Pending decisions still carry their evidence so the exact action can be reviewed immediately.
const compactBrowserApproval = (path: '$' | '$.data') => {
  const screenshot = `coalesce(json_extract(json,'${path}.page.screenshot'),'')`;
  return `json_set(json,
      '${path}.page.screenshot','', '${path}.page.text','',
      '${path}.evidence',json_object(
        'screenshotBytes',length(${screenshot})*3/4 - (substr(${screenshot},-1)='=') - (substr(${screenshot},-2,1)='='),
        'textBytes',length(CAST(coalesce(json_extract(json,'${path}.page.text'),'') AS BLOB))))`;
};

export const workspaceComputerApprovals = (board: Board): ComputerApproval[] => {
  const open = computerApprovalLifecycle.groups.open;
  return (
    board.db
      .prepare(`SELECT CASE WHEN json_extract(json,'$.status') IN (${open.map(() => '?').join(',')})
        THEN json ELSE ${compactBrowserApproval('$')} END AS json
        FROM entities WHERE kind='computer_approval' ORDER BY rowid DESC`)
      .all(...open) as { json: string }[]
  ).map(({ json }) => JSON.parse(json) as ComputerApproval);
};

export const workspacePacketApproval = (approval: Approval): Approval =>
  approval.artifacts?.length
    ? {
        ...approval,
        artifacts: approval.artifacts.map((artifact) => ({
          ...artifact,
          bytes: '',
          byteSize: Buffer.byteLength(artifact.bytes, 'base64'),
        })),
      }
    : approval;

/** Large source documents and saved turn bodies are fetched only by their open views. */
export const workspaceCards = (board: Board): Card[] => {
  const card = `json_set(json_remove(json,'$.sourceHtml'), '$.description','')`;
  const latestAssessment = `json_extract(json,'$.formAssessments[#-1]')`;
  return (
    board.db
      .prepare(`SELECT CASE WHEN json_array_length(json,'$.formAssessments') > 0
        THEN json_set(${card}, '$.formAssessments', json_array(json_set(json_remove(${latestAssessment},
          '$.page.controls','$.page.diagnostics','$.page.elements','$.page.uninspected'), '$.page.text','')))
        ELSE ${card} END AS json
    FROM entities WHERE kind='card' ORDER BY rowid`)
      .all() as { json: string }[]
  ).map((row) => JSON.parse(row.json) as Card);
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
const withoutRunDetails = (path: '$' | '$.data') =>
  `json_remove(json, ${runDetails.map((field) => `'${path}.${field}'`).join(',')})`;
const compactRunSql = `SELECT id, ${withoutRunDetails('$')} AS json,
    ${compactRunColumns} FROM entities WHERE kind='run'`;
type CompactRunCache = { cursor: number; runs: Map<string, Run> };
const compactRunCaches = new WeakMap<Board, CompactRunCache>();
/**
 * Every run row carries its frozen role/skill configuration, so one scan reads all of it. Scan
 * once per board, then refetch only runs named by newer append-only events. Events commit in the
 * same transaction as their projection (other connections append them too), so rolled-back or
 * external writes never leave a stale entry. Map order is first-event order, which is the
 * projection's insertion (rowid) order.
 */
export const workspaceRuns = (board: Board): Run[] => {
  // An enclosing transaction may still roll back; never cache its uncommitted projection.
  const cacheable = !board.db.inTransaction;
  const runs = board.db.transaction(() => {
    const cursor =
      (board.db.prepare('SELECT max(id) AS id FROM events').get() as { id: number | null }).id ?? 0;
    const cache = cacheable ? compactRunCaches.get(board) : undefined;
    if (cache?.cursor === cursor) return cache.runs;
    const rows = (sql: string, ...args: unknown[]) =>
      board.db.prepare(sql).all(...args) as (CompactRunRow & { id: string })[];
    const runs = cache?.runs ?? new Map<string, Run>();
    if (!cache)
      for (const row of rows(`${compactRunSql} ORDER BY rowid`))
        runs.set(row.id, compactRunRow(row));
    else
      for (const { id } of board.db
        .prepare(
          `SELECT json_extract(json,'$.entityId') AS id FROM events
            WHERE id > ? AND json_extract(json,'$.kind')='run' GROUP BY 1 ORDER BY min(id)`,
        )
        .all(cache.cursor) as { id: string }[]) {
        const [row] = rows(`${compactRunSql} AND id=?`, id);
        if (row) runs.set(id, compactRunRow(row));
        else runs.delete(id);
      }
    if (cacheable) compactRunCaches.set(board, { cursor, runs });
    return runs;
  })();
  // Callers own the returned runs; the cache keeps its own copies.
  return structuredClone([...runs.values()].reverse());
};

/** Recent activity keeps the event envelope and milestones; large source and turn bodies live in detail views. */
export const workspaceEvents = (board: Board): BoardEvent[] => {
  const card = `json_set(json_remove(json,'$.data.sourceHtml','$.data.formAssessments',
    '$.data.applicationContext'), '$.data.description','')`;
  const rows = board.db
    .prepare(
      `SELECT id, CASE
         WHEN json_extract(json,'$.kind')='card'
           THEN CASE WHEN json_type(json,'$.data.packet')='object'
             THEN json_set(${card}, '$.data.packet.coverLetter','', '$.data.packet.formAnswers','',
               '$.data.packet.note','', '$.data.packet.claims',json('[]'))
             ELSE ${card} END
         WHEN json_extract(json,'$.kind')='run'
           THEN json_patch(${withoutRunDetails('$.data')},
             json_object('data',json_object(
               'model',coalesce(nullif(json_extract(json,'$.data.configuration.role.model'),''),json_extract(json,'$.data.model')),
               'reasoning',coalesce(nullif(json_extract(json,'$.data.configuration.role.reasoning'),''),json_extract(json,'$.data.reasoning')))))
         WHEN json_extract(json,'$.kind') IN ('deep_review','review_subagent')
           THEN json_remove(json,'$.data.originalResume','$.data.finalResume','$.data.before','$.data.after','$.data.assessment')
         WHEN json_extract(json,'$.kind')='computer_approval'
           THEN ${compactBrowserApproval('$.data')}
         WHEN json_extract(json,'$.kind') IN ('task','message','chat_request')
           THEN json_set(json,'$.data.content','')
         WHEN json_extract(json,'$.kind')='user_input'
           THEN json_set(json,'$.data.continuationNotes','')
         ELSE json END AS json FROM events ORDER BY id DESC LIMIT 100`,
    )
    .all() as { id: number; json: string }[];
  return rows.map(({ id, json }) => {
    const event = decodeEvent(json);
    return {
      ...event,
      id,
      data:
        event.kind === 'approval' ? workspacePacketApproval(event.data as Approval) : event.data,
    };
  });
};

/** The queue still receives complete instructions for work that can run or be retried. */
export const workspaceTasks = (board: Board): AgentTask[] =>
  (
    board.db
      .prepare(`SELECT CASE WHEN json_extract(json,'$.status') IN ('completed','cancelled')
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
