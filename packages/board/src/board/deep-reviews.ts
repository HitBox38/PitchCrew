import type {
  DeepReview,
  DeepReviewSummary,
  ReviewAssessment,
  ReviewSubagent,
} from '@pitchcrew/core';
import type { Board } from '../index.ts';

export const listDeepReviews = (board: Board, cardId: string, offset: number, limit = 10) => {
  const rows = board.db
    .prepare(
      "SELECT json_extract(json,'$.id') AS id,json_extract(json,'$.cardId') AS cardId,json_extract(json,'$.runId') AS runId,json_extract(json,'$.status') AS status,json_extract(json,'$.stage') AS stage,json_extract(json,'$.summary') AS summary,json_extract(json,'$.createdAt') AS createdAt,json_extract(json,'$.updatedAt') AS updatedAt,json_extract(json,'$.deadlineAt') AS deadlineAt FROM entities WHERE kind='deep_review' AND json_extract(json,'$.cardId')=? ORDER BY rowid DESC LIMIT ? OFFSET ?",
    )
    .all(cardId, limit + 1, offset) as DeepReviewSummary[];
  return { reviews: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null };
};

export const conversationReviewPage = (
  board: Board,
  conversationId: string,
  reviewIds: string[],
  offset: number,
) => {
  const rows = board.db
    .prepare(
      `SELECT id FROM entities WHERE kind='deep_review' AND id IN (SELECT value FROM json_each(?))
        AND (json_extract(json,'$.threadId')=? OR json_extract(json,'$.sourceThreadId')=?)
      ORDER BY rowid DESC LIMIT 2 OFFSET ?`,
    )
    .all(JSON.stringify(reviewIds), conversationId, conversationId, offset) as { id: string }[];
  return { reviewId: rows[0]?.id, nextReviewOffset: rows.length > 1 ? offset + 1 : null };
};

export const deepReviewDetail = (board: Board, report: DeepReview, offset = 0) => {
  const children = board.db
    .prepare(
      "SELECT json FROM entities WHERE kind='review_subagent' AND json_extract(json,'$.reviewId')=? ORDER BY rowid LIMIT 21 OFFSET ?",
    )
    .all(report.id, offset) as { json: string }[];
  return {
    report,
    subagents: children.slice(0, 20).map((row) => JSON.parse(row.json) as ReviewSubagent),
    nextOffset: children.length > 20 ? offset + 20 : null,
  };
};

export const deepReviewSecondOpinionVerdicts = (board: Board, reviewId: string) =>
  board.db
    .prepare(
      `SELECT json_extract(json,'$.runId') AS runId,
        json_extract(json,'$.perspective') AS perspective,
        json_extract(json,'$.stage') AS stage,
        json_extract(json,'$.assessment.perspectives[0].verdict') AS verdict
      FROM entities WHERE kind='review_subagent' AND json_extract(json,'$.reviewId')=?
        AND json_extract(json,'$.status')='completed'
        AND json_type(json,'$.assessment.perspectives[0].verdict')='text'
      ORDER BY rowid`,
    )
    .all(reviewId) as (Pick<ReviewSubagent, 'runId' | 'perspective' | 'stage'> & {
    verdict: ReviewAssessment['perspectives'][number]['verdict'];
  })[];
