import { RuntimeSettings } from '@/components/RoleSettings/components/RuntimeSettings.tsx';
import { runtimeLabels } from '@/lib/labels.ts';
import { seatIsolationWarning } from '@/lib/runtimes.ts';
import type { StepProps } from '../types.ts';

export const RuntimeStep = ({ draft, changeRole, data }: StepProps) => {
  const role = draft.role;
  const catalog = data.runtimes.find((runtime) => runtime.id === role.runtime);
  if (!catalog)
    return (
      <p role="alert">The selected runtime is no longer available. Close setup and try again.</p>
    );
  const isolation = seatIsolationWarning(data.runtimes, role.workflow ?? 'chat', role.runtime);
  return (
    <div className="agent-wizard-step">
      <p className="optional">
        Runs on an installed CLI, which keeps its own sign-in and model settings.
      </p>
      <RuntimeSettings
        bare
        role={{ ...role, id: 'new-agent' }}
        runtime={role.runtime}
        model={role.model}
        reasoning={role.reasoning ?? null}
        setReasoning={(value) =>
          changeRole({
            reasoning: typeof value === 'function' ? value(role.reasoning ?? null) : value,
          })
        }
        enabled={role.enabled}
        setEnabled={(value) =>
          changeRole({ enabled: typeof value === 'function' ? value(role.enabled) : value })
        }
        setRuntime={(value) =>
          changeRole({
            runtime: typeof value === 'function' ? value(role.runtime) : value,
            model: '',
            reasoning: null,
          })
        }
        setModel={(value) =>
          changeRole({ model: typeof value === 'function' ? value(role.model) : value })
        }
        runtimeItems={data.runtimes.map((runtime) => ({
          value: runtime.id,
          label: `${runtimeLabels[runtime.id]}${runtime.available ? '' : ' (unavailable)'}`,
        }))}
        runtimeAvailable={catalog.available}
        runtimeCatalog={catalog}
      />
      {isolation ? <output className="form-error block">{isolation}</output> : null}
      {role.runtime === 'demo' ? (
        <p className="optional">
          Demo returns fictional, deterministic results. Select an installed runtime for live agent
          work.
        </p>
      ) : null}
      {!catalog.available ? (
        <p className="optional">
          You can create this agent paused and install its runtime before enabling it.
        </p>
      ) : null}
    </div>
  );
};
