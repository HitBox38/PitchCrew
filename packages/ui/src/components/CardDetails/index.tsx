import { useEffect } from 'react';
import { recoverablePanel } from '@/LoadRecovery/index.tsx';
import { CardDetailsContent } from './components/CardDetailsContent.tsx';
import { useCardSource } from './hooks/useCardSource.ts';
import { usePacketFolder } from './hooks/usePacketFolder.ts';
import { JobApplication, JobActivity } from './sections.ts';
import type { CardDetailsProps } from './types.ts';

/** Renders the saved job at once; only its posting text loads, and Application and Activity on first visit. */
const SelectedJob = (props: CardDetailsProps) => {
  const source = useCardSource(props.card, props.data.workspace === true);
  const packetFolder = usePacketFolder(props.card.id, props.card.updatedAt);
  useEffect(() => {
    if (props.initialSection === 'application') void JobApplication.preload();
    if (props.initialSection === 'activity') void JobActivity.preload();
  }, [props.initialSection]);
  return (
    <CardDetailsContent
      {...props}
      card={source.card}
      sourceReady={source.ready}
      sourceCurrent={source.current}
      sourceError={source.error}
      retrySource={source.retry}
      packetFolder={packetFolder}
    />
  );
};

export const CardDetails = recoverablePanel(SelectedJob, 'Job details');
