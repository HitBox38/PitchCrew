import { z } from 'zod';
import type { Snapshot } from '@pitchcrew/core';
import { workspaceDeltaHeader } from '@pitchcrew/core/workspace-delta';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CrewService } from '../service.ts';
import { workspaceDelta } from './workspace-delta.ts';

interface WorkspaceVersion {
  etag: string;
  revision: string | null;
  snapshot: Snapshot;
}

const recentVersions = 4;
// Fields built by immutable board caches (`crew/workspace-sections.ts`, `workspaceEntities`).
// Other inputs may be daemon objects that change in place, so they are copied on every build.
const cachedSections = new Set([
  'cards',
  'chatRequests',
  'userInputs',
  'tasks',
  'messages',
  'notificationMessages',
  'runs',
  'approvals',
  'computerApprovals',
]);

/** Conditional polling is private to the current daemon; ordinary callers still get a full snapshot. */
export const registerSnapshot = (
  app: FastifyInstance,
  service: Pick<CrewService, 'snapshot' | 'snapshotRevision'>,
) => {
  const instance = randomUUID();
  const inflight = new Map<string, Promise<Snapshot>>();
  const versions = new Map<string, WorkspaceVersion>();
  let nextVersion = 0;
  const readWorkspace = async (revision: string, deferWorkspaceDetails: boolean) => {
    const key = `${revision}:${deferWorkspaceDetails}`;
    const existing = inflight.get(key);
    if (existing) return existing;
    const pending = service.snapshot({ workspace: true, deferWorkspaceDetails });
    inflight.set(key, pending);
    try {
      return await pending;
    } finally {
      if (inflight.get(key) === pending) inflight.delete(key);
    }
  };
  const versionForRevision = (revision: string) =>
    [...versions.values()].find((version) => version.revision === revision);
  // Cached board sections keep their identity until they change, so only changed ones are copied.
  let previous: { source: Snapshot; copy: Snapshot } | undefined;
  const copyChanged = (source: Snapshot): Snapshot => {
    const copy = Object.fromEntries(
      Object.entries(source).map(([key, value]) => [
        key,
        cachedSections.has(key) && previous?.source[key as keyof Snapshot] === value
          ? previous!.copy[key as keyof Snapshot]
          : structuredClone(value),
      ]),
    ) as unknown as Snapshot;
    previous = { source, copy };
    return copy;
  };
  const readVersion = async (revision: string, live: boolean) => {
    const cached = versionForRevision(revision);
    if (cached) return cached;
    // Keep the exact body as a base even if the daemon updates objects in the next tick.
    const snapshot = copyChanged(await readWorkspace(revision, true));
    const settled = await service.snapshotRevision({ live }).then(
      (value) => value === revision,
      () => false,
    );
    const equivalent = settled ? versionForRevision(revision) : undefined;
    if (equivalent) return equivalent;
    // A read that crossed a mutation can serve as a patch base but cannot justify a future 304.
    const version = {
      etag: `W/"${instance}-delta-${++nextVersion}"`,
      revision: settled ? revision : null,
      snapshot,
    };
    versions.set(version.etag, version);
    if (versions.size > recentVersions) versions.delete(versions.keys().next().value!);
    return version;
  };
  app.get('/api/snapshot', async (request, reply) => {
    const query = z
      .object({ view: z.literal('workspace').optional(), live: z.literal('1').optional() })
      .parse(request.query);
    const workspace = query.view === 'workspace';
    // A connected workspace stream delivers streaming text and activity; without it, poll them.
    const live = !workspace || query.live === '1';
    const revision = await service.snapshotRevision({ live });
    reply.header('cache-control', 'private, no-store');
    if (workspace) reply.header('vary', workspaceDeltaHeader);
    const validator = request.headers['if-none-match'];
    if (workspace && request.headers[workspaceDeltaHeader] === '1') {
      const base = validator ? versions.get(validator) : undefined;
      const current = await readVersion(revision, live);
      reply.header('etag', current.etag);
      if (base === current) return reply.code(304).send();
      return base ? workspaceDelta(base.etag, base.snapshot, current.snapshot) : current.snapshot;
    }
    const etag = `W/"${instance}-${workspace ? 'workspace' : 'full'}-${revision}"`;
    reply.header('etag', etag);
    if (validator === etag) return reply.code(304).send();
    // Label with the revision from before the asynchronous snapshot. Any intervening mutation
    // changes the next validator, so a racing response cannot suppress the next refresh.
    return workspace ? readWorkspace(revision, false) : service.snapshot();
  });
};
