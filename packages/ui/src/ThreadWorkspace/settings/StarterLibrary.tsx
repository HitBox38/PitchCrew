import { useState } from 'react';
import { baseSkills } from '@pitchcrew/core/base-skills';
import { Button } from '@pitchcrew/design-system/button';
import { StarterSkillErrors } from '@/SkillsView/components/StarterSkillErrors.tsx';
import type { SkillsViewModel } from '@/SkillsView/types.ts';

const readableName = (name: string) =>
  name.replaceAll('-', ' ').replace(/^./, (initial) => initial.toUpperCase());

export const StarterLibrary = (model: SkillsViewModel) => {
  const [all, setAll] = useState(false);
  const query = model.query.trim().toLowerCase();
  const options = query
    ? baseSkills.filter((item) =>
        [item.name, readableName(item.name), item.description, item.source].some((text) =>
          text.toLowerCase().includes(query),
        ),
      )
    : all
      ? baseSkills
      : baseSkills.slice(0, 4);
  return (
    <section className="skills-starters" aria-label="Starter skills">
      {model.data.starterSkillErrors?.length ? <StarterSkillErrors {...model} /> : null}
      <h3>Starter skills</h3>
      {!options.length && <output>No starter skills match your search.</output>}
      <ul className="skills-starter-list" hidden={!options.length}>
        {options.map((item) => {
          const action = item.sourceType === 'bundled' ? 'Add' : 'Import';
          return (
            <li key={item.name} className="skills-starter">
              <div>
                <strong title={item.name}>{readableName(item.name)}</strong>
                <p title={item.note ?? item.description}>{item.description}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={model.working}
                aria-label={action + ' ' + item.name}
                onClick={() => model.setEditing('import', item)}
              >
                {action}
              </Button>
            </li>
          );
        })}
      </ul>
      {!query && baseSkills.length > 4 && (
        <Button size="sm" variant="ghost" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Show fewer' : 'Show all ' + baseSkills.length + ' starter skills'}
        </Button>
      )}
    </section>
  );
};
