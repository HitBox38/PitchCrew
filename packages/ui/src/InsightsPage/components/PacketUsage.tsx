import { skillAgents } from '@/lib/skill-usage.ts';
import { deliveryText, quotedText, type PacketUsageReport } from '../packet-usage.ts';
import { UsageList } from './UsageList.tsx';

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
        unit="packet"
        activeLabel="cited"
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
        unit="run"
        activeLabel="delivered"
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
