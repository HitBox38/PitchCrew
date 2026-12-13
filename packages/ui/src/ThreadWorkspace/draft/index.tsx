import { AttentionBar } from '../AttentionBar.tsx';
import { JobLinks } from '../jobs/JobLinks.tsx';
import { MessageSquare } from 'lucide-react';
import { Button } from '@pitchcrew/design-system/button';
import { DraftActions } from './DraftActions.tsx';
import { ResumeJob } from './ResumeJob.tsx';
import { EarlierWork } from '../chat/EarlierWork.tsx';
import { useThreadFrame } from '../context.ts';
import { useDraft } from './useDraft.ts';
import { DraftComposer } from './DraftComposer.tsx';
import { DraftOptions } from './DraftOptions.tsx';
import { JobTimeline } from './JobTimeline.tsx';
import '@/styles/chat.css';
import { useChatPreferenceStore } from '@/ChatView/preferences.ts';
import '../chat/chat.css';
import './draft.css';

export const ThreadDraft = ({ agent }: { agent?: string }) => {
  const model = useDraft(agent);
  const width = useChatPreferenceStore((state) => state.width);
  const { current, showDetails, draft } = useThreadFrame();
  if (!draft && model.card && current?.messageTarget && !model.pending) {
    return <ResumeJob draftKey={model.draftKey} />;
  }
  return (
    <section aria-label="New thread" className="tc-chat chat-workspace" data-chat-width={width}>
      <div className="tc-lane chat-panel tw-draft" data-job={!!model.card || undefined}>
        {model.card && <DraftActions options={() => model.setOptions(true)} />}
        {!draft && model.card && <EarlierWork />}
        {model.card && !draft ? (
          <JobTimeline card={model.card}>
            <div className="tw-job-links">
              {!showDetails && <JobLinks card={model.card} />}
              {model.eligible && !model.draft && !model.files.length && !model.pending && (
                <Button
                  className="tw-starter"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    model.changeDraft('How does this role fit my experience?', []);
                    model.input.current?.focus();
                  }}
                >
                  <MessageSquare aria-hidden="true" size={14} /> Ask about fit
                </Button>
              )}
            </div>
          </JobTimeline>
        ) : (
          <h2>
            {model.card ? 'New thread for ' + model.card.company : 'What are you working on?'}
          </h2>
        )}
        {model.card && <AttentionBar key={model.card.id} />}
        <DraftComposer model={model} />
        {model.options && <DraftOptions model={model} />}
      </div>
    </section>
  );
};
