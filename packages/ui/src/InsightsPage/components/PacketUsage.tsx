import { skillAgents } from '@/lib/skill-usage.ts';
import type { PacketUsageReport } from '../packet-usage.ts';
import { UsageList } from './UsageList.tsx';

const quotedText = ({ coverage, cited }: PacketUsageReport['notes'][number]) => {
  if (coverage === null) return 'No current text to compare';
  if (!coverage && cited) return 'Quotes no longer match this note';
  const value = coverage * 100;
  const percent =
    value > 0 && value < 1 ? '<1' : value > 99 && value < 100 ? '>99' : Math.round(value);
  return `${percent}% of current text quoted`;
};

const deliveryText = (skill: PacketUsageReport['skills'][number]) => {
  const { automatic, selected, on_demand, assigned } = skill;
  return (
    [
      automatic && `${automatic} automatic`,
      selected && `${selected} selected`,
      on_demand && `${on_demand} on demand`,
    ]
      .filter(Boolean)
      .join(' · ') || (assigned ? 'Available but never read' : 'No recorded assignments')
  );
};

export const PacketUsage = ({
  report: { packets, tracked, notes, skills },
  filtered,
}: {
  report: PacketUsageReport;
  filtered: boolean;
}) => (
  <section className="ui-section insights-usage" aria-labelledby="insights-usage">
    <h2 className="ui-section-heading" id="insights-usage">
      Profile and skill usage
      <span className="ui-section-action insights-note">
        {packets} {packets === 1 ? 'packet' : 'packets'} · {tracked} agent{' '}
        {tracked === 1 ? 'run' : 'runs'}
      </span>
    </h2>
    <div className="insights-pair">
      <UsageList
        title="Profile notes"
        noun="notes"
        hint="Each job’s latest packet counts once. Text coverage counts overlapping quotes once."
        empty={
          packets
            ? 'No Profile notes to compare.'
            : filtered
              ? 'No packets match these filters.'
              : 'Draft a packet to see Profile citations here.'
        }
        rows={
          packets
            ? notes.map((note) => ({
                id: note.name,
                name: note.name,
                count: note.cited,
                total: packets,
                detail: quotedText(note),
              }))
            : []
        }
      />
      <UsageList
        title="Agent skills"
        noun="skills"
        hint="Each bar shows how often an agent received the skill when assigned. Repeat reads count once per run."
        empty={
          filtered
            ? 'No skill assignments match these filters.'
            : 'Skill delivery will appear as agents work.'
        }
        rows={skills.map((skill) => ({
          id: skill.id,
          name: skill.name,
          count: skill.delivered,
          total: skill.assigned,
          detail: deliveryText(skill),
          breakdown: [
            skillAgents(skill),
            skill.drafts &&
              `In ${skill.drafts} latest ${skill.drafts === 1 ? 'packet' : 'packets'}`,
          ]
            .filter(Boolean)
            .join(' · '),
        }))}
      >
        {filtered && (
          <p className="insights-note">
            Dates apply to run start times. Tags limit runs to linked jobs.
          </p>
        )}
      </UsageList>
    </div>
  </section>
);
