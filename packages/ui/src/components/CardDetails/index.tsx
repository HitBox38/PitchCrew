import { useEffect, useState } from 'react';
import { recoverablePanel } from '@/LoadRecovery/index.tsx';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { JobLoading } from './components/JobLoading.tsx';
import { useCardSource } from './hooks/useCardSource.ts';
import { usePacketFolder } from './hooks/usePacketFolder.ts';
import { JobApplication, JobActivity } from './sections.ts';
import type { CardDetailsProps } from './types.ts';

const Content = retryableLazy(
  () => import('./components/CardDetailsContent.tsx'),
  'CardDetailsContent',
);

/** Start the posting and code together. Keep the loading shell closeable while either is pending. */
const SelectedJob = (props: CardDetailsProps) => {
  const source = useCardSource(props.card, props.data.workspace === true);
  const packetFolder = usePacketFolder(props.card.id, props.card.updatedAt);
  const [codeReady, setCodeReady] = useState(false);
  useEffect(() => {
    let open = true;
    void Content.preload().then(() => {
      if (open) setCodeReady(true);
    });
    return () => {
      open = false;
    };
  }, []);
  useEffect(() => {
    if (props.initialSection === 'application') void JobApplication.preload();
    if (props.initialSection === 'activity') void JobActivity.preload();
  }, [props.initialSection]);
  if (!source.ready || !codeReady)
    return (
      <JobLoading
        card={props.card}
        onClose={props.onClose}
        packetFolder={packetFolder}
        error={source.error}
        onRetry={source.retry}
      />
    );
  return (
    <Content
      {...props}
      card={source.card}
      sourceCurrent={source.current}
      sourceError={source.error}
      retrySource={source.retry}
      packetFolder={packetFolder}
    />
  );
};

export const CardDetails = recoverablePanel(SelectedJob, 'Job details');
