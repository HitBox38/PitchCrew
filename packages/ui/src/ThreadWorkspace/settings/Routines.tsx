import { Plus } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { Input } from '@pitchcrew/design-system/input';
import { FormSelect } from '@/FormSelect/index.tsx';
import { RoutineAvailability } from '@/RoutinesPage/components/RoutineAvailability.tsx';
import { RoutineDialogs } from '@/RoutinesPage/components/RoutineDialogs.tsx';
import { useRoutinesPage } from '@/RoutinesPage/hooks/useRoutinesPage.ts';
import { routinesFact } from '@/RoutinesPage/schedule-preview.ts';
import { Schedule } from './Schedule.tsx';
import type { WorkspaceProps } from './types.ts';
import './routines.css';

export const Routines = (props: WorkspaceProps) => {
  const { data, action } = props;
  const model = useRoutinesPage(data, action);
  return (
    <div className="thread-pref-scroll">
      <div className="thread-pref-column">
        <section aria-label="Schedule">
          <div className="thread-pref-tools">
            <h2>Scheduled routines</h2>
            <Button size="sm" data-routine-focus="new" onClick={() => model.setEditing('new')}>
              <Plus /> New routine
            </Button>
          </div>
          <p className="thread-pref-summary">
            <RoutineAvailability />
          </p>
        </section>
        {data.routines.length ? (
          <div className="thread-pref-tools">
            <Input
              type="search"
              aria-label="Search routines"
              placeholder="Search routines"
              value={model.query}
              onChange={(event) => model.setQuery(event.target.value)}
            />
            <FormSelect
              label="Filter by agent"
              className="routines-agent-filter"
              value={model.filter}
              onValueChange={model.setFilter}
              options={[
                { value: 'all', label: 'All agents' },
                ...data.roles.map((role) => ({ value: role.id, label: role.name })),
              ]}
            />
          </div>
        ) : null}
        {model.error && !model.deleting && (
          <p role="alert" className="form-error">
            {model.error}
          </p>
        )}
        {model.routines.length ? (
          <div>
            {model.routines.length > 1 && (
              <p className="thread-pref-summary">{routinesFact(model.routines)}</p>
            )}
            <ul aria-label="Routines" className="thread-pref-items">
              {model.routines.map((routine) => (
                <Schedule key={routine.id} routine={routine} controller={model} {...props} />
              ))}
            </ul>
          </div>
        ) : (
          <div className="thread-pref-empty">
            {data.routines.length ? (
              <>
                <p>No routines match these filters.</p>
                <Button variant="outline" size="sm" onClick={model.clearFilters}>
                  Clear filters
                </Button>
              </>
            ) : (
              <p>No routines scheduled. Create one to have an agent repeat a task.</p>
            )}
          </div>
        )}
        <RoutineDialogs controller={model} {...props} />
      </div>
    </div>
  );
};
