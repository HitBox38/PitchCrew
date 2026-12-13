import { useStableCallbacks } from '@/lib/use-stable-callbacks.ts';
import { Suspense, useEffect } from 'react';
import type { Card } from '@pitchcrew/core';
import { useCardSource } from '@/components/CardDetails/hooks/useCardSource.ts';
import { useCardDetails } from '@/components/CardDetails/hooks/useCardDetails.ts';
import { usePacketFolder } from '@/components/CardDetails/hooks/usePacketFolder.ts';
import { DiscardChanges } from '@/components/DiscardChanges/index.tsx';
import { cardPacketApproval } from '@/ClayInterface/packet-guidance.ts';
import { decisionDestination } from '../tools/decisions/destination.ts';
import type { JobSection } from '@/components/CardDetails/types.ts';
import { Grip, usePanelSize } from '../resize.tsx';
import { returnToPanelControl } from '../panel-focus.ts';
import { threadOverlayOpen } from '../overlays.ts';
import { useThreadFrame } from '../context.ts';
import { InspectorContents } from './InspectorContents.tsx';
import { JobEditor } from './JobEditor.tsx';
import './inspector.css';

export const Inspector = ({ card, initialSection }: { card: Card; initialSection: JobSection }) => {
  const {
    app: { data, navigate, action, working, attention },
    inspect,
    inspection,
    body,
    closeJob: close,
  } = useThreadFrame();
  const source = useCardSource(card, data.workspace === true);
  const packetFolder = usePacketFolder(card.id, card.updatedAt);
  const model = useCardDetails({
    card: source.card,
    data,
    working,
    action,
    packetFolder,
    initialSection,
    sourceReady: source.ready,
    sourceCurrent: source.current,
    sourceError: source.error,
    retrySource: source.retry,
    onClose: () => {
      inspect(null);
      returnToPanelControl('Job tools');
    },
    onNavigateAway: () => inspect(null),
    onChat: (thread, run) => {
      // The guard has allowed leaving. A chat on this same job keeps the inspector's key.
      inspect(null);
      void navigate({ to: '/chat/$thread', params: { thread }, search: { run } });
    },
    packetLocation: 'in Needs you',
    onPacket: () => {
      inspect(null);
      const packet = cardPacketApproval(card, data.approvals);
      const waiting = attention.find((item) => item.cardId === card.id);
      if (packet) void navigate(decisionDestination(packet.id, data, attention));
      else void navigate({ to: '/', search: { item: waiting?.key } });
    },
  });
  const { setTab } = model;
  useEffect(() => {
    setTab(initialSection);
  }, [initialSection, setTab, inspection]);
  const { dismiss } = useStableCallbacks({ dismiss: model.onClose });
  useEffect(() => {
    close.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !threadOverlayOpen() &&
        close.current?.closest('aside')?.contains(event.target as Node)
      )
        dismiss();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [dismiss, close]);
  const size = usePanelSize('inspector', 478, 336, 360, body);
  return (
    <aside
      className="tw-inspector"
      aria-label="Job tools"
      style={{ width: size.width }}
      data-full={model.comparing || undefined}
    >
      <Grip {...size} reverse label="Resize job tools" />
      <InspectorContents model={model} close={close} />
      <DiscardChanges guard={model.guard} />
      {model.editingCard && (
        <Suspense fallback={<output>Opening editor…</output>}>
          <JobEditor
            card={model.editingCard}
            saveBlocker={model.editBlocker}
            onClose={() => model.setEditing(false)}
          />
        </Suspense>
      )}
    </aside>
  );
};
