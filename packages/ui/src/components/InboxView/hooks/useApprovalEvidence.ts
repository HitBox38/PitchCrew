import { useEffect, useState } from 'react';
import { loadBrowserApproval, loadPacketApproval } from '../api.ts';
import type { ApprovalRequest } from '../types.ts';

interface Evidence {
  request: ApprovalRequest;
  artifactPages?: Record<string, number>;
}

export const useApprovalEvidence = (request: ApprovalRequest) => {
  const { approval, kind, key } = request;
  const [result, setResult] = useState<{
    source: ApprovalRequest['approval'];
    evidence?: Evidence;
    error?: string;
  }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!approval.compact) return;
    const controller = new AbortController();
    const load = async (): Promise<Evidence> => {
      if (kind === 'browser') {
        const detail = await loadBrowserApproval(approval.id, controller.signal);
        return { request: { kind, key, approval: detail.approval } };
      }
      const detail = await loadPacketApproval(approval.id, controller.signal);
      return {
        request: { kind, key, approval: detail.approval },
        artifactPages: detail.artifactPages,
      };
    };
    void load().then(
      (evidence) => {
        if (!controller.signal.aborted) setResult({ source: approval, evidence });
      },
      (failure: unknown) => {
        if (!controller.signal.aborted)
          setResult({
            source: approval,
            error: failure instanceof Error ? failure.message : 'Could not load approval evidence.',
          });
      },
    );
    return () => controller.abort();
  }, [approval, kind, key, attempt]);
  const current = result?.source === approval ? result : undefined;
  return {
    evidence: approval.compact ? current?.evidence : { request },
    error: approval.compact ? current?.error : undefined,
    retry: () => {
      setResult(undefined);
      setAttempt((value) => value + 1);
    },
  };
};
