import { StarterLibrary } from './StarterLibrary.tsx';
import { ChevronRight, Import, Plus } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Input } from '@pitchcrew/design-system/input';
import { availableSkillUpdates } from '@/lib/skill-updates.ts';
import { SkillCheckButton } from '@/AgentUpdates/components/SkillCheckButton.tsx';
import { SkillAgentSelect } from '@/SkillsView/components/SkillAgentSelect.tsx';
import { SkillUpdates } from '@/SkillsView/components/SkillUpdates.tsx';
import { StarterSkills } from '@/SkillsView/components/StarterSkills.tsx';
import { assignment } from '@/SkillsView/helpers.ts';
import type { SkillsViewModel } from '@/SkillsView/types.ts';

export const SkillLibrary = (model: SkillsViewModel) => {
  const { data, working, setEditing, updatesOnly, skills, pending } = model;
  const empty = !data.skills.length && model.filter === 'all' && !updatesOnly;
  const compact =
    !availableSkillUpdates(data).length && !data.skillUpdates?.checks.some((check) => check.error);
  return (
    <>
      <div className="thread-pref-tools">
        <h2>Skill library</h2>
        {compact && (
          <section aria-label="Skill updates" title="Check for skill updates">
            <SkillCheckButton />
          </section>
        )}
        <Button size="sm" variant="outline" disabled={working} onClick={() => setEditing('import')}>
          <Import /> Import
        </Button>
        <Button size="sm" disabled={working} onClick={() => setEditing('new')}>
          <Plus /> Add skill
        </Button>
      </div>
      {!compact && <SkillUpdates {...model} />}
      <div className="thread-pref-tools">
        <Input
          type="search"
          aria-label="Search skills"
          placeholder={empty ? 'Search starter skills' : 'Search skills'}
          value={model.query}
          onChange={(event) => model.setQuery(event.target.value)}
        />
        {!empty && <SkillAgentSelect {...model} />}
        {pending.size > 0 && (
          <Button
            variant={updatesOnly ? 'outline' : 'ghost'}
            size="sm"
            aria-pressed={updatesOnly}
            onClick={model.onUpdatesOnly}
          >
            Updates only ({pending.size})
          </Button>
        )}
      </div>
      {skills.length ? (
        <ul aria-label="Skills" className="thread-pref-items">
          {skills.map((skill) => (
            <li key={skill.id}>
              <Button
                variant="ghost"
                className="thread-skill"
                onClick={() => model.setSelectedId(skill.id)}
              >
                <span>
                  <strong>{skill.name}</strong>
                  {pending.has(skill.id) && <small>Update available</small>}
                  <span>{skill.description}</span>
                </span>
                <span>{assignment(skill, data.roles)}</span>
                <ChevronRight />
              </Button>
            </li>
          ))}
        </ul>
      ) : !empty ? (
        <div className="thread-pref-empty">
          <p>No skills match these filters.</p>
          <Button size="sm" variant="outline" onClick={model.clearFilters}>
            Clear filters
          </Button>
        </div>
      ) : null}
      {empty ? <StarterLibrary {...model} /> : <StarterSkills {...model} />}
    </>
  );
};
