import { useState } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { Users } from 'lucide-react';
import { CrewFilter } from './CrewFilter.tsx';
import { useNow } from '@/ClayInterface/hooks/useNow.ts';
import { CrewDismissed } from '@/CrewPage/components/CrewDismissed.tsx';
import { CrewLens } from '@/CrewPage/components/CrewLens/index.tsx';
import { CrewRetired } from '@/CrewPage/components/CrewRetired.tsx';
import { CrewWaiting } from '@/CrewPage/components/CrewWaiting.tsx';
import { CrewUpdateReview } from '@/CrewPage/components/CrewUpdateReview.tsx';
import {
  crewRoster,
  crewStatus,
  crewSummary,
  pendingProposals,
  runtimeLine,
  roleToggleBody,
} from '@/CrewPage/helpers.ts';
import { pendingInstructionUpdates } from '@/lib/instruction-updates.ts';
import { useWorkspaceNavigation } from '@/workspace-navigation.ts';
import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { ToolEmpty } from '../ToolEmpty.tsx';
import { AgentRow } from './AgentRow.tsx';
import { NewAgent } from './NewAgent.tsx';
import './agents.css';

export const Agents = () => {
  const [query, setQuery] = useState('');
  const { updates: updatesOnly } = useSearch({ from: '/crew' });
  const navigate = useNavigate({ from: '/crew' });
  const { openRoleChat } = useWorkspaceNavigation();
  const data = useWorkspaceStore((state) => state.data);
  const working = useWorkspaceStore((state) => state.working);
  const setRoleId = useWorkspaceStore((state) => state.setRoleId);
  const act = useWorkspaceStore((state) => state.act);
  const action = useWorkspaceStore((state) => state.action);
  const now = useNow();
  if (!data) return null;
  const updates = pendingInstructionUpdates(data);
  const changes = updates.length + pendingProposals(data).length;
  const review = (id: string) => void navigate({ search: (old) => ({ ...old, review: id }) });
  const roles = crewRoster(data.roles).filter(
    (role) =>
      (!updatesOnly || updates.some((update) => update.roleId === role.id)) &&
      [role.name, runtimeLine(role, data)].some((value) =>
        value.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  return (
    <div className="tw-tool-scroll">
      <NewAgent data={data} working={working} />
      <CrewUpdateReview data={data} action={action} working={working} />
      <div className="tw-tool-column">
        <section aria-label="Agents">
          <CrewFilter
            query={query}
            setQuery={setQuery}
            changes={updatesOnly ? 0 : changes}
            summary={crewSummary(data)}
          />
          {updatesOnly && <CrewWaiting data={data} updates={updates} onReview={review} />}
          {roles.map((role) => (
            <AgentRow
              key={role.id}
              {...{ data, role, working, now }}
              update={updates.find((update) => update.roleId === role.id)}
              status={crewStatus(role, data, now)}
              onConfigure={() => setRoleId(role.id)}
              onChat={() => void openRoleChat(role.id)}
              onReview={() => review(role.id)}
              onToggle={() =>
                act(
                  '/roles/' + role.id,
                  'PUT',
                  roleToggleBody(role),
                  role.name + (role.enabled ? ' paused' : ' resumed'),
                )
              }
            />
          ))}
          {!roles.length ? <ToolEmpty icon={Users} title="No matching agents" /> : null}
        </section>
        <CrewLens data={data} now={now} />
        <CrewDismissed data={data} onReview={review} />
        <CrewRetired roles={data.roles.filter((role) => role.retiredAt)} />
      </div>
    </div>
  );
};
