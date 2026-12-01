import type { CrewContext } from '../crew/types.ts';

export const observeBoardDispatch = (context: CrewContext, requestId: string, runId: string) => {
  if (!context.funnelUsage) return;
  try {
    // Quota holds and explicit retries can replace the delivery's runId. Saved runs retain it.
    const earlier = context.board.db
      .prepare(
        `SELECT 1 FROM entities WHERE kind='run' AND id<>?
         AND json_extract(json,'$.requestId')=? AND json_extract(json,'$.mode')='workflow'
         AND COALESCE(json_extract(json,'$.purpose'),'')<>'source-extraction' LIMIT 1`,
      )
      .get(runId, requestId);
    if (!earlier) context.funnelUsage.record('workflow_started', {});
  } catch {
    /* Usage collection cannot interrupt queue delivery. */
  }
};
