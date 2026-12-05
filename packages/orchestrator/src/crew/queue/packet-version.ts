import { digestPacket, fixedRead, resolveStoredValue } from '@pitchcrew/board';
import type { Card, ChatRequest, Packet } from '@pitchcrew/core';
import type { CrewContext } from '../types.ts';

export const newerPacketReason =
  'Skipped because a newer packet was saved after this work was queued.';

// Compare with the card snapshot before the work was first recorded, including legacy requests.
// The packet may be a stored-data marker: it is resolved in JS, never here.
const packetWhenQueued = fixedRead(`
  SELECT json_extract(json, '$.data.packet') AS packet
  FROM events
  WHERE json_extract(json, '$.entityId') = ?
    AND json_extract(json, '$.kind') = 'card'
    AND id < (
      SELECT min(id) FROM events
      WHERE json_extract(json, '$.entityId') = ? AND json_extract(json, '$.kind') = ?
    )
  ORDER BY id DESC
  LIMIT 1
`);

export const newerPacketSaved = (
  context: CrewContext,
  card: Pick<Card, 'id' | 'packet'>,
  kind: 'task' | 'chat_request',
  id: string,
): boolean => {
  if (!card.packet) return false;
  const record = packetWhenQueued(context.board.db).get(card.id, id, kind) as
    | { packet: string | null }
    | undefined;
  if (!record) return false;
  if (record.packet === null) return true;
  // A missing stored packet throws: that is a storage fault, never a newer packet.
  const queued = resolveStoredValue(context.board, record.packet, `job ${card.id}'s queued packet`);
  return digestPacket(card.id, queued as Packet) !== digestPacket(card.id, card.packet);
};

/** External Scout relays use a leading Writer address and a numbered part on the first line. */
export const isExternalRewritePart = (request: ChatRequest, roleId: string): boolean => {
  if (!request.external) return false;
  const header =
    /^\[External MCP agent\]\r?\n@([a-z0-9-]+)[ \t]+(?:this is[ \t]+)?part[ \t]+([1-9]\d*)[ \t]+of[ \t]+([1-9]\d*)\b/i.exec(
      request.content,
    );
  if (!header || header[1]?.toLowerCase() !== roleId) return false;
  const part = Number(header[2]);
  const total = Number(header[3]);
  return Number.isSafeInteger(total) && total > 1 && part <= total;
};
