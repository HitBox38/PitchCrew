import type { CardDetailsModel } from '../types.ts';
import { Button } from '@pitchcrew/design-system/button';
import { JobPacket } from './JobPacket.tsx';
import { DocumentStyleControl } from '@/DocumentStyles/index.tsx';

export const ApplicationDocuments = ({ model }: { model: CardDetailsModel }) => {
  const { card } = model;
  return (
    <div className="space-y-3">
      <Button variant="ghost" size="sm" className="-ml-3 flex w-fit" onClick={model.openWriting}>
        Writing guide
      </Button>
      <DocumentStyleControl
        card={card}
        action={model.action}
        busy={model.busy || model.working}
        writer={model.documentWriter?.name}
        onShorten={model.documentWriter ? model.shortenResume : undefined}
        onWord={() => {
          model.exportChoices.setFormat('docx');
          model.openApplication('export');
        }}
      />
      {/* Without a packet the row's status says Not drafted and the dock offers the draft. */}
      {card.packet ? <JobPacket {...model} /> : null}
    </div>
  );
};
