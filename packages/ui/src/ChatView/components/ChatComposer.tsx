import { useRef, type RefObject } from 'react';
import { Button } from '@pitchcrew/design-system/button';
import { chatPanelPresence } from '../presence.ts';
import type { ComposerSuggestion } from '@/ChatComposer/types.ts';
import { ComposerInput } from './ComposerInput.tsx';
import { ComposerFooter } from './ComposerFooter.tsx';
import { ComposerContext } from './ComposerContext.tsx';
import { ComposerHint } from '@/ChatView/components/ComposerHint.tsx';
import type { ChatComposerProps } from '@/ChatView/types.ts';
import { PromptInput } from '@/components/ai-elements/prompt-input/components/PromptInput.tsx';
import { isRetiredRuntime, retiredRuntimeMessage } from '@pitchcrew/core/states';
import { runtimeLabel } from '@/lib/labels.ts';
import { ComposerRecovery } from './ComposerRecovery.tsx';
import { composerSubmitMode } from '../composer-retry.ts';

export const ChatComposer = ({
  composerRef,
  openQuestion,
  ...props
}: ChatComposerProps & {
  hidden?: boolean;
  composerRef: RefObject<HTMLElement | null>;
  openQuestion?: () => void;
}) => {
  chatPanelPresence.usePresent('composer-hidden', !!props.hidden);
  const { role, available, error, send, addFiles } = props;
  const disabled = !available;
  const contextActions = useRef<
    ((action: NonNullable<ComposerSuggestion['action']>) => void) | null
  >(null);
  return (
    <section
      className="chat-compose"
      tabIndex={-1}
      aria-label="Message composer"
      data-shortcut-scope="input"
      ref={composerRef}
      hidden={props.hidden}
      inert={props.hidden || undefined}
    >
      {props.participants.length === 1 && (!role.enabled || !available) ? (
        <p className="form-error">
          {role.retiredAt
            ? `${role.name} is retired. Its conversation is kept for reference.`
            : !role.enabled
              ? `${role.name} is paused. Enable this role in its settings to chat.`
              : isRetiredRuntime(role.runtime)
                ? retiredRuntimeMessage(role.runtime)
                : `${runtimeLabel(role.runtime)} is not available. Choose an installed runtime in role settings.`}
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      <ComposerRecovery key={props.thread} thread={props.thread} />
      <PromptInput
        onSubmit={({ text }) => send(text, composerSubmitMode(props))}
        className="chat-prompt"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return;
          event.preventDefault();
          if (!disabled) addFiles(Array.from(event.dataTransfer.files));
        }}
      >
        {openQuestion ? (
          <div className="flex w-full justify-end px-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="max-md:min-h-11 pointer-coarse:min-h-11"
              onClick={openQuestion}
            >
              Answer pending question
            </Button>
          </div>
        ) : null}
        <ComposerContext {...props} />
        <ComposerInput
          {...props}
          disabled={disabled}
          onAction={(action) => contextActions.current?.(action)}
        />
        <ComposerFooter {...props} contextActions={contextActions} />
      </PromptInput>
      <ComposerHint role={role} />
    </section>
  );
};
