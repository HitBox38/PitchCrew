import type { ReactNode, Ref } from 'react';
import { PromptInput } from '@/components/ai-elements/prompt-input/components/PromptInput.tsx';
import { PromptInputFooter } from '@/components/ai-elements/prompt-input/components/PromptInputFooter.tsx';
import { PromptInputSubmit } from '@/components/ai-elements/prompt-input/components/PromptInputSubmit.tsx';
import { ArrowUp } from 'lucide-react';
import './chat/composer.css';

export const ComposerRegion = ({
  children,
  hidden,
  regionRef,
}: {
  children: ReactNode;
  hidden?: boolean;
  regionRef?: Ref<HTMLElement>;
}) => (
  <section
    ref={regionRef}
    className="chat-compose tc-compose"
    aria-label="Message composer"
    data-shortcut-scope="input"
    hidden={hidden}
    inert={hidden || undefined}
    tabIndex={-1}
  >
    {children}
  </section>
);

interface FrameProps {
  children: ReactNode;
  tools: ReactNode;
  actions: ReactNode;
  send: (text: string) => Promise<unknown> | void;
  addFiles?: (files: File[]) => void;
  submit?: { ariaLabel: string; disabled: boolean; title?: string; text?: string };
}

export const ComposerFrame = ({ children, tools, actions, send, addFiles, submit }: FrameProps) => (
  <PromptInput
    className="tc-prompt"
    onSubmit={async ({ text }) => {
      await send(text);
    }}
    onDragOver={(e) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault();
    }}
    onDrop={(e) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault();
      addFiles?.(Array.from(e.dataTransfer.files));
    }}
  >
    {children}
    <PromptInputFooter className="tc-toolbar">
      {tools}
      <div className="tc-actions">
        {actions}
        {submit && (
          <PromptInputSubmit
            className="tc-send"
            aria-label={submit.ariaLabel}
            title={submit.title}
            disabled={submit.disabled}
          >
            <ArrowUp size={17} aria-hidden="true" />
            {submit.text && submit.text !== 'Send' ? <span>{submit.text}</span> : null}
          </PromptInputSubmit>
        )}
      </div>
    </PromptInputFooter>
  </PromptInput>
);
