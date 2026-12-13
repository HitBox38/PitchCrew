import type { useCardDetails } from './hooks/useCardDetails.ts';
import type { usePacketFolder } from './hooks/usePacketFolder.ts';
import type { Action } from '@/WorkspaceStore/index.ts';
import type { Card, Run, Snapshot } from '@pitchcrew/core';

export type JobSection = 'job' | 'application' | 'activity';
export type ApplicationSection = 'brief' | 'documents' | 'reviews' | 'export';
export interface CardDetailsProps {
  card: Card;
  data: Snapshot;
  action: Action;
  working: boolean;
  initialSection?: JobSection;
  onClose: () => void;
  /** Close without returning focus when navigating to a different surface. */
  onNavigateAway?: () => void;
  /** Where the workspace shows this job's exact packet decision. */
  packetLocation?: 'on Home' | 'in Needs you';
  onPacket: () => void;
  onChat: (thread: string, runId: string) => void;
}
/** The open sheet's props: the saved card renders at once while its posting text loads. */
export type CardDetailsContentProps = CardDetailsProps & {
  sourceReady: boolean;
  sourceCurrent: boolean;
  sourceError: string;
  retrySource: () => void;
  packetFolder: PacketFolder;
};
export type CardDetailsModel = ReturnType<typeof useCardDetails>;
export type PacketFolder = ReturnType<typeof usePacketFolder>;
export type JobActionsProps = CardDetailsModel;
export type JobHeadingProps = Pick<CardDetailsModel, 'card'>;
export type JobMetadataProps = Pick<CardDetailsModel, 'card'>;
export type JobHistoryProps = Pick<CardDetailsModel, 'data' | 'card'>;
export type JobStateProps = Pick<CardDetailsModel, 'card'>;
export type JobOverviewProps = CardDetailsModel;
export type JobPacketProps = Pick<CardDetailsModel, 'document' | 'setDocument' | 'card'>;
export type JobTabsProps = CardDetailsModel;
export type OutcomeActionsProps = Pick<CardDetailsModel, 'card' | 'working' | 'run'>;
export type PacketDocumentPickerProps = Pick<CardDetailsModel, 'document' | 'setDocument'>;
/** `handedOff`: the run is waiting, but the user already answered its question. */
export type JobAgent = { run: Run; name: string; detail?: string; handedOff?: boolean };
