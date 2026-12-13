import { useRef } from 'react';
import { useThreadFrame } from '../context.ts';
import { ComposerFrame } from '../ComposerFrame.tsx';
import { Button } from '@pitchcrew/design-system/button';
import type { ComposerSuggestion } from '@/ChatComposer/types.ts';
import type { ChatComposerProps } from '@/ChatView/types.ts';
import { ComposerAttachmentMenu } from '@/ChatView/components/ComposerAttachmentMenu.tsx';
import { ComposerContext } from '@/ChatView/components/ComposerContext.tsx';
import { ComposerInput } from '@/ChatView/components/ComposerInput.tsx';
import { ComposerRuntime } from '@/ChatView/components/ComposerRuntime.tsx';
import { ComposerRecipient } from '@/ChatView/components/ComposerRecipient.tsx';
import { ComposerOptions } from '@/ChatView/components/ComposerOptions.tsx';
import { ComposerStop } from '@/ChatView/components/ComposerStop.tsx';
import { ConversationSelect } from '@/ChatView/components/ConversationSelect.tsx';
import { composerSubmitMode } from '@/ChatView/composer-retry.ts';
import {
  composerSendActionState,
  composerSubmitPresentation,
} from '@/ChatView/composer-actions.ts';
import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';

type Action = NonNullable<ComposerSuggestion['action']>;
export const ThreadComposer = (props: ChatComposerProps & { answer?: () => void }) => {
  const { section } = useThreadFrame();
  const locked = props.busy || !!section;
  const actions = useRef<((action: Action) => void) | null>(null);
  const stable = useStableCallbacks({ patchConversation: props.patchConversation });
  const state = composerSendActionState(props);
  const submit = composerSubmitPresentation(props, state.hasInput);
  return (
    <ComposerFrame
      send={(text) => props.send(text, composerSubmitMode(props))}
      addFiles={props.available ? props.addFiles : undefined}
      tools={
        <>
          <ComposerAttachmentMenu
            key={props.thread}
            {...props}
            busy={locked}
            contextActions={actions}
          />
          <ComposerRecipient {...props} onDelegate={() => actions.current?.('delegate')} />
          <ComposerOptions
            role={props.role}
            conversation={props.conversation}
            working={props.working}
            panelRole={props.browserPanel.roles.find((item) => item.id === props.role.id)}
            patchConversation={stable.patchConversation}
          />
        </>
      }
      actions={
        <>
          <ComposerRuntime {...props} />
          {state.canStop ? <ComposerStop {...props} /> : null}
        </>
      }
      submit={state.showSubmit ? submit : undefined}
    >
      <ComposerContext {...props} busy={locked} />
      {props.answer ? (
        <Button variant="ghost" size="sm" className="tc-answer" onClick={props.answer}>
          Answer pending question
        </Button>
      ) : null}
      <ComposerInput
        {...props}
        jobLocked={!!section}
        disabled={!props.available}
        onAction={(action) => actions.current?.(action)}
      />
      {state.note ? <p className="tc-note">{state.note}</p> : null}
      {state.showFollowUp ? (
        <div className="tc-followup">
          <ConversationSelect
            label="Follow-up action"
            description={state.activeLabel}
            displayValue={state.activeLabel}
            value={props.sendMode}
            items={state.items}
            disabled={props.working}
            onChange={(value) => props.setSendMode(value as 'queue' | 'interrupt')}
          />
        </div>
      ) : null}
    </ComposerFrame>
  );
};
