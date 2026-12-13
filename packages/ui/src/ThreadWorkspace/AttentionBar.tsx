import { useState, Suspense, useSyncExternalStore } from 'react';
import {
  getVisibleBrowserApprovals,
  subscribeBrowserApprovalVisibility,
} from '@/AgentBrowser/approval-visibility.ts';
import { ChevronDown } from 'lucide-react';
import { attentionKindLabel } from '@/lib/attention-labels.ts';
import { retryableLazy } from '@/lib/retryable-lazy.ts';
import { useThreadFrame } from './context.ts';

const Request = retryableLazy(() => import('./ThreadRequest.tsx'), 'ThreadRequest');

export const AttentionBar = () => {
  const { app, current, chat, browser, draft } = useThreadFrame();
  const visible = useSyncExternalStore(
    subscribeBrowserApprovalVisibility,
    getVisibleBrowserApprovals,
    getVisibleBrowserApprovals,
  );
  // Keep job-wide requests available. Each thread owns its own questions and approvals.
  const asks = current?.asks.filter(
    (item) =>
      (!item.threadId || (chat ? item.threadId === chat.id : !draft)) &&
      !(item.kind === 'question' && chat && item.threadId === chat.id) &&
      !(item.kind === 'browser' && visible.has(item.entityId)),
  );
  const [expanded, expand] = useState<string>();
  const [dismissed, dismiss] = useState<readonly string[]>([]);
  // Only an explicit collapse dismisses an approval. Opening a sibling doesn't
  // reset that choice, and a new leading approval can still open immediately.
  const manual = asks?.find((item) => item.key === expanded);
  if (expanded && !manual) expand(undefined);
  const pending = dismissed.filter((key) => current?.asks.some((item) => item.key === key));
  if (pending.length !== dismissed.length) dismiss(pending);
  if (!asks?.length) return null;
  const first = asks[0];
  const automatic = !browser && first.kind === 'browser' && !dismissed.includes(first.key);
  const selected = manual ?? (automatic ? first : undefined);
  return (
    <section className="tw-attention" aria-label="Needs you in this thread">
      <div className="tw-asks">
        {asks.map((item) => (
          <button
            type="button"
            key={item.key}
            aria-expanded={item.key === selected?.key}
            onClick={() => {
              const closing = item.key === selected?.key;
              expand(closing ? undefined : item.key);
              if (item.kind === 'browser')
                dismiss(
                  closing ? [...dismissed, item.key] : dismissed.filter((key) => key !== item.key),
                );
            }}
          >
            <span className="clay-bead" data-tone={item.tone} data-size="sm" />
            {item.kind === 'browser' ? 'Approval' : attentionKindLabel(item, app.data)}
            <ChevronDown size={12} />
          </button>
        ))}
      </div>
      {selected && (
        <Suspense fallback={<output>Opening request…</output>}>
          <Request key={selected.key} item={selected} />
        </Suspense>
      )}
    </section>
  );
};
