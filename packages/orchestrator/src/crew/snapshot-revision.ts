import { isListedProfileFilename } from '@pitchcrew/core/profile-filenames';
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readDataVersion, readEventHead } from './board-cursor.ts';
import type { CrewContext } from './types.ts';

/** Match readProfile's inputs without reading note contents or the board's large projections. */
const profileRevision = async (directory: string) => {
  const path = join(directory, 'profile');
  const files = await readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const names = files.filter(isListedProfileFilename).sort();
  return Promise.all(
    names.map(async (name) => {
      const info = await stat(join(path, name));
      return [name, info.ino, info.size, info.mtimeMs, info.ctimeMs];
    }),
  );
};

/**
 * Every snapshot input outside SQLite belongs here. Compare values rather than mutation hooks:
 * connector transitions, runtime discovery, file edits and live activity have no board event.
 * The event cursor covers this connection's board writes and `data_version` other connections'.
 * Activity checkpoints write outside the event log and change nothing a snapshot shows.
 * `live: false` leaves out streaming text and activity, which the chat stream delivers; every
 * scheduler admission input must be here or have its own deadline in the scheduler gate.
 */
export const snapshotRevision = async (
  context: CrewContext,
  { live = true }: { live?: boolean } = {},
): Promise<string> => {
  const profile = await profileRevision(context.directory);
  const revision = {
    database: readEventHead(context.board.db),
    externalDatabase: readDataVersion(context.board.db),
    profile,
    onboarding: context.onboarding.get(),
    packetRules: context.packetRules.current(),
    instructionUpdates: context.instructionUpdatePreferences.dismissed(),
    skillUpdates: context.skillUpdateChecks.revision(),
    profileOrganization: context.profileOrganization.get(),
    runtimes: context.runtimes,
    // Queue reasons read it; it can change while the runtime list stays the same.
    runtimesPending: context.runtimesPending ?? false,
    runtimeMaintenance: context.runtimeMaintenance.revision(),
    connectors: context.connectors.status(),
    detectors: context.detectors.revision(),
    starterSkillErrors: context.starterSkillErrors,
    controllers: [...context.controllers.keys()],
    ...(live && {
      streamingMessages: [...context.streamingMessages.values()],
      activity: [...context.runActivities],
    }),
    queueChains: [...context.queueChains],
    queueReservations: [...context.queueReservations],
  };
  return createHash('sha256').update(JSON.stringify(revision)).digest('hex');
};
