import type { ChatComposerProps } from '../types.ts';
import { ComposerStop } from './ComposerStop.tsx';
import { ConversationSelect } from './ConversationSelect.tsx';
import { ComposerSubmit } from './ComposerSubmit.tsx';
import { composerSendActionState } from '../composer-actions.ts';

export const ComposerSendActions = (props: ChatComposerProps) => {
  const state = composerSendActionState(props);
  return (
    <div className="chat-send-actions">
      {state.showFollowUp ? (
        <ConversationSelect
          label="Follow-up action"
          displayValue={
            <>
              <span className="chat-followup-wide">{state.activeLabel}</span>
              <span className="chat-followup-short">{state.shortLabel}</span>
            </>
          }
          description={state.activeLabel}
          className="chat-send-note"
          disabled={props.working}
          value={props.sendMode}
          items={state.items}
          onChange={(value) => props.setSendMode(value as 'queue' | 'interrupt')}
        />
      ) : null}
      {state.note ? <span className="chat-send-note">{state.note}</span> : null}
      {state.canStop ? <ComposerStop {...props} /> : null}
      {state.showSubmit ? <ComposerSubmit {...props} hasInput={state.hasInput} /> : null}
    </div>
  );
};
