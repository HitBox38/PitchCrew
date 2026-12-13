import type { Snapshot } from '@pitchcrew/core';
import { isListedProfileFilename } from '@pitchcrew/core/profile-filenames';
import { createHash } from 'node:crypto';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { noteRevisions } from './note-revision.ts';
import { readDataVersion, readEventHead } from './board-cursor.ts';
import { liveThinkingRevision } from './chat-activity.ts';
import type { CrewContext } from './types.ts';

/** Use file metadata for stable notes and avoid the board's large projections. */
const profileRevision = async (context: CrewContext) => {
  const path = join(context.directory, 'profile');
  const files = await readdir(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const names = files.filter(isListedProfileFilename).sort();
  const fingerprint =
    process.platform === 'win32'
      ? noteRevisions(
          context,
          names.map((name) => join(path, name)),
        )
      : undefined;
  const revisions = await Promise.all(
    names.map(async (name) => {
      const file = join(path, name);
      try {
        const info = await stat(file);
        if (fingerprint) return [name, ...(await fingerprint(file, info))];
        return [name, info.ino, info.size, info.mtimeMs, info.ctimeMs];
      } catch (error) {
        // The user may have moved a note since readdir.
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }),
  );
  return revisions.filter((entry) => entry !== undefined);
};

/**
 * Exhaustive classification of every Snapshot field so adding a new field fails typecheck until
 * its revision source is explicitly accounted for in `snapshotRevision`.
 */
export const snapshotRevisionSources = {
  cards: 'board',
  roles: 'board',
  skills: 'board',
  skillProposals: 'board',
  runs: 'board',
  approvals: 'board',
  artifactPages: 'board',
  computerApprovals: 'board',
  events: 'board',
  messages: 'board',
  notificationMessages: 'board',
  messageHistory: 'board',
  proposals: 'board',
  pipelineReviews: 'board',
  tasks: 'board',
  delegationRounds: 'board',
  routines: 'board',
  userInputs: 'board',
  conversations: 'board',
  chatRequests: 'board',
  memories: 'board',
  profileProposals: 'board',
  trackingSignals: 'board',
  trackingScans: 'board',
  profile: 'non-board',
  onboarding: 'non-board',
  packetRules: 'non-board',
  instructionUpdates: 'non-board',
  skillUpdates: 'non-board',
  profileOrganization: 'non-board',
  runtimes: 'non-board',
  runtimeMaintenance: 'non-board',
  connectors: 'non-board',
  quality: 'non-board',
  starterSkillErrors: 'non-board',
  queue: 'non-board',
  streamingMessages: 'live',
  activityRuns: 'live',
  workspace: 'static',
  dataDirectory: 'static',
  demoAvailable: 'static',
} as const satisfies Record<keyof Snapshot, 'board' | 'non-board' | 'live' | 'static'>;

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
  const profile = await profileRevision(context);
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
      thinking: liveThinkingRevision(context),
    }),
    queueChains: [...context.queueChains],
    queueReservations: [...context.queueReservations],
  };
  return createHash('sha256').update(JSON.stringify(revision)).digest('hex');
};
