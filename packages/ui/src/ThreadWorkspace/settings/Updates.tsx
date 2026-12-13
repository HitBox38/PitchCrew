import type { Snapshot } from '@pitchcrew/core';
import { SkillUpdateSettings } from '@/AgentUpdates/components/SkillUpdateSettings.tsx';
import { UpdateSettings } from '@/AppUpdates/components/UpdateSettings.tsx';
import { UpdateReviews } from '@/SettingsPage/components/UpdateReviews.tsx';
import { RuntimeUpdatesLink } from '@/SettingsPage/components/RuntimeUpdatesLink.tsx';
import { pendingInstructionUpdates } from '@/lib/instruction-updates.ts';
import { pendingSkillUpdates } from '@/lib/skill-updates.ts';

export const Updates = ({ data }: { data: Snapshot }) => {
  const waiting = pendingInstructionUpdates(data).length + pendingSkillUpdates(data).length;
  return (
    <>
      {waiting > 0 && <UpdateReviews />}
      <UpdateSettings />
      <RuntimeUpdatesLink />
      <SkillUpdateSettings />
      {!waiting && <UpdateReviews />}
    </>
  );
};
