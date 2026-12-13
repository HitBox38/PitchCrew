import type { AttentionTier } from '@/lib/attention.ts';
import { useMemo, type RefObject } from 'react';
import { CheckCheck, Plus } from 'lucide-react';
import { Accordion } from '@pitchcrew/design-system/accordion';
import { Button } from '@pitchcrew/design-system/button';
import { QuestionRecoveries } from '@/Decisions/components/QuestionRecoveries.tsx';
import { NeedsTier } from '@/HomePage/components/NeedsTier.tsx';
import { DeskToolsContext } from '@/HomePage/hooks/useDeskTools.ts';
import type { Desk } from '@/HomePage/hooks/useDesk.ts';
import type { HomeModel } from '@/HomePage/hooks/useHome.ts';
import { crewLine } from '@/HomePage/helpers.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { ToolEmpty } from '../ToolEmpty.tsx';

const requests: Record<AttentionTier, string> = {
  1: 'Urgent',
  2: 'Blocked work',
  3: 'Job decisions',
  4: 'Confirm records',
  5: 'Suggestions',
};

type WaitingProps = Pick<HomeModel, 'data' | 'now'> & {
  tray: RefObject<HTMLDivElement | null>;
  desk: Desk;
};

export const Waiting = ({ data, desk, tray, now }: WaitingProps) => {
  // Opening Job tools navigates away from the desk. Its lifetime belongs to the
  // thread, so the classic sheet's focus and release callbacks do not apply here.
  const openCard = useWorkspaceStore((state) => state.openCard);
  const tools = useMemo(
    () => ({ ...desk.tools, openCard, keepRequestLabel: true }),
    [desk.tools, openCard],
  );
  const setAdd = useWorkspaceStore((state) => state.setAdd);
  const waiting = desk.entries.some((entry) => entry.type === 'live');
  return (
    <section aria-label="Ranked requests">
      <QuestionRecoveries questions={data.userInputs} />
      <DeskToolsContext value={tools}>
        <div ref={tray} className="tw-needs-list">
          <Accordion
            value={desk.desk.openKey ? [desk.desk.openKey] : []}
            onValueChange={(keys) => desk.open((keys[0] as string | undefined) ?? null)}
            onKeyDown={desk.keys}
          >
            {desk.sections.map((section) => (
              <NeedsTier
                key={section.tier}
                section={
                  section.decided ? section : { ...section, caption: requests[section.tier] }
                }
                desk={desk.desk}
                data={data}
                now={now}
                fold={desk.fold}
                fresh={desk.fresh}
              />
            ))}
          </Accordion>
          {!waiting ? (
            <ToolEmpty icon={CheckCheck} title="You’re caught up">
              <p tabIndex={-1} data-needs-end="">
                {crewLine(data, now)}
              </p>
              {!data.cards.length && data.onboarding?.status !== 'setup' ? (
                <Button variant="outline" size="sm" onClick={() => setAdd(true)}>
                  <Plus aria-hidden="true" /> Add your first job
                </Button>
              ) : null}
            </ToolEmpty>
          ) : null}
        </div>
      </DeskToolsContext>
      <p className="sr-only" aria-live="polite">
        {desk.said}
      </p>
    </section>
  );
};
