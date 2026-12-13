import { AccordionSection } from '@pitchcrew/design-system/accordion';
import { SourceBlock } from '@/components/SourceBlock/index.tsx';
import type { BrowserAction } from '@pitchcrew/core';
import { actionFields } from '../helpers.ts';

export const BrowserActionSummary = ({
  action,
  expandPayload,
}: {
  action: BrowserAction;
  expandPayload?: boolean;
}) => {
  return (
    <>
      <dl className="browser-action-summary">
        {actionFields(action).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              {value === '' ? (
                <em>Empty text</em>
              ) : expandPayload && label === 'Purpose' && value === 'submission' ? (
                'Submit application'
              ) : (
                value
              )}
            </dd>
          </div>
        ))}
      </dl>
      <AccordionSection
        className="approval-preview"
        heading="Exact action details"
        defaultOpen={expandPayload}
      >
        <SourceBlock label="Action JSON" value={JSON.stringify(action, null, 2)} />
      </AccordionSection>
    </>
  );
};
