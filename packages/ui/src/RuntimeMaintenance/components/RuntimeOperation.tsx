import type { RuntimeUpdateInfo } from '@pitchcrew/core';
import { SourceBlock } from '@/components/SourceBlock/index.tsx';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { CircleCheck, CircleAlert, LoaderCircle } from 'lucide-react';

export const RuntimeOperation = ({ update }: { update: RuntimeUpdateInfo }) => {
  const operation = update.operation;
  if (!operation) return null;
  const running = !operation.finishedAt;
  const failed = operation.stage === 'failed' || operation.stage === 'interrupted';
  const Icon = running ? LoaderCircle : failed ? CircleAlert : CircleCheck;
  return (
    <div
      aria-live="polite"
      className="settings-runtime-operation"
      data-failed={failed || undefined}
    >
      <div className="flex items-start gap-2">
        <Icon
          className={`mt-0.5 shrink-0 ${running ? 'animate-spin motion-reduce:animate-none' : ''}`}
          size={16}
          aria-hidden="true"
        />
        <div className="min-w-0 space-y-1 wrap-anywhere">
          <p className="font-semibold">{stageLabels[operation.stage]}</p>
          <p className="quiet">{operation.detail}</p>
          {running ? (
            <p className="quiet">
              You can leave this page. Queued work resumes after verification.
            </p>
          ) : null}
        </div>
      </div>
      {failed && update.manualCommand ? (
        <div className="space-y-2 pl-6">
          <p className="quiet">
            Run this command in your terminal to update manually, then recheck the runtime.
          </p>
          <SourceBlock
            value={update.manualCommand}
            label="Manual update command"
            className="my-0"
          />
        </div>
      ) : null}
      {operation.output ? (
        <Collapsible className="pl-6">
          <CollapsibleTrigger className="settings-text-trigger">
            Installer output
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <SourceBlock value={operation.output} label="Installer output" className="my-0" />
          </CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
};

const stageLabels = {
  preparing: 'Preparing update…',
  updating: 'Installing update…',
  verifying: 'Verifying installation…',
  succeeded: 'Runtime updated',
  failed: 'Update failed',
  interrupted: 'Update interrupted',
};
