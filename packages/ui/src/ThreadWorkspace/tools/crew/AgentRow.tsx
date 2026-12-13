import { ChevronDown, MessageSquare, Sparkles } from 'lucide-react';
import type { Snapshot } from '@pitchcrew/core';
import { Button } from '@pitchcrew/design-system/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@pitchcrew/design-system/collapsible';
import { RoleAvatar } from '@/components/RoleAvatar/index.tsx';
import { CrewTimeline } from '@/CrewPage/components/CrewTimeline.tsx';
import { CrewStatusTray } from '@/CrewPage/components/CrewStatusTray.tsx';
import { CrewCardMenu } from '@/CrewPage/components/CrewCardMenu.tsx';
import { capabilityLine, runtimeLine } from '@/CrewPage/helpers.ts';
import type { CrewCardProps } from '@/CrewPage/types.ts';

export const AgentRow = ({ data, ...props }: CrewCardProps & { data: Snapshot }) => {
  const { role, now, status, update, onConfigure, onChat, onReview } = props;
  return (
    <Collapsible className="tw-agent">
      <div className="tw-tool-line">
        <Button
          variant="ghost"
          className="tw-agent-name"
          aria-label={'Configure ' + role.name}
          onClick={onConfigure}
        >
          <RoleAvatar agentRole={role.id} />
          <span>
            {role.name}
            <small>{runtimeLine(role, data)}</small>
          </span>
        </Button>
        {update ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={'Compare instructions for ' + role.name}
            onClick={onReview}
          >
            <Sparkles aria-hidden="true" />
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={'Chat with ' + role.name}
          onClick={onChat}
        >
          <MessageSquare aria-hidden="true" />
        </Button>
        <CrewCardMenu {...props} />
      </div>
      <CrewStatusTray name={role.name} status={status} />
      <CollapsibleTrigger className="tw-agent-more" title={'Today’s activity for ' + role.name}>
        {capabilityLine(role).label}
        <span className="tw-fill" />
        <span className="sr-only">Today’s activity for {role.name}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <CrewTimeline roleId={role.id} name={role.name} now={now} />
      </CollapsibleContent>
    </Collapsible>
  );
};
