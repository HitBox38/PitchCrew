import { ChatComposerEditor } from '@/ChatComposer/index.tsx';
import { Button } from '@pitchcrew/design-system/button';
import { ComposerAttachments } from '@/ChatView/components/ComposerAttachments.tsx';
import type { DraftModel } from './useDraft.ts';

import { ComposerFrame, ComposerRegion } from '../ComposerFrame.tsx';
import { PromptInputBody } from '@/components/ai-elements/prompt-input/components/PromptInputBody.tsx';
import { ComposerHint } from '@/ChatView/components/ComposerHint.tsx';
import { DraftRuntime, DraftToolbar } from './DraftToolbar.tsx';
export const DraftComposer = ({ model: m }: { model: DraftModel }) => {
  return (
    <ComposerRegion>
      {m.error && (
        <p className="form-error" role="alert">
          {m.error}
        </p>
      )}
      {!m.eligible && (
        <div className="tc-runtime-help">
          Choose an available lead agent.
          <Button variant="outline" size="sm" onClick={() => m.app.go('crew')}>
            Crew
          </Button>
        </div>
      )}
      <ComposerFrame
        send={m.send}
        addFiles={m.pending ? undefined : m.addFiles}
        tools={<DraftToolbar model={m} />}
        actions={<DraftRuntime model={m} />}
        submit={{ ariaLabel: 'Send first message', disabled: !m.canSend }}
      >
        <ComposerAttachments files={m.files} removeFile={m.removeFile} disabled={m.pending} />
        <PromptInputBody>
          <ChatComposerEditor
            thread={m.draftKey}
            inputRef={m.input}
            value={m.draft}
            references={m.draftReferences}
            disabled={m.pending}
            label="First message"
            placeholder="Write a message…"
            suggestions={m.suggestions}
            onFiles={m.addFiles}
            onChange={m.changeDraft}
            onAction={(action) =>
              action === 'attach'
                ? m.attach()
                : action === 'skills'
                  ? m.app.go('skills')
                  : m.setOptions(true)
            }
            onSend={() => void m.send()}
          />
        </PromptInputBody>
      </ComposerFrame>
      {m.role && <ComposerHint role={m.role} />}
    </ComposerRegion>
  );
};
