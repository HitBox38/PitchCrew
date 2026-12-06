import type { ChatComposerProps } from '../types.ts';
import { PromptInputSubmit } from '@/components/ai-elements/prompt-input/components/PromptInputSubmit.tsx';
import { Send } from 'lucide-react';
import { composerSubmitPresentation } from '../composer-actions.ts';

export const ComposerSubmit = ({
  hasInput,
  ...props
}: ChatComposerProps & { hasInput: boolean }) => {
  const submit = composerSubmitPresentation(props, hasInput);
  return (
    <PromptInputSubmit
      className="button primary chat-send"
      aria-label={submit.ariaLabel}
      title={submit.title}
      disabled={submit.disabled}
    >
      <Send size={15} />
      <span>{submit.text}</span>
    </PromptInputSubmit>
  );
};
