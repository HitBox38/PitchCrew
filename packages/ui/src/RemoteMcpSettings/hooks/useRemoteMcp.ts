import type { RemoteMcpInfo } from '@pitchcrew/core';
import { useEffect, useRef, useState } from 'react';
// react-doctor-disable-next-line react-doctor/no-flush-sync -- Commits updated remote MCP state before returning so callers can move focus to rendered controls.
import { flushSync } from 'react-dom';
import { changeRemoteMcp, loadRemoteMcp } from '../api.ts';

export const useRemoteMcp = () => {
  const [info, setInfo] = useState<RemoteMcpInfo | null>(null);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [savedFor, setSavedFor] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [uncertain, setUncertain] = useState(false);
  const [revision, setRevision] = useState(0);
  const pending = useRef(false);
  const blocked = useRef(false);
  const generation = useRef(0);
  const mounted = useRef(false);
  const recoverFocus = useRef(false);
  useEffect(() => {
    if (!uncertain || busy || !recoverFocus.current) return;
    recoverFocus.current = false;
    document.getElementById('remote-mcp-check')?.focus({ preventScroll: true });
  }, [uncertain, busy]);
  // react-doctor-disable-next-line react-doctor/no-set-state-after-await-in-effect -- Cleanup aborts requests and gates all state updates behind cancelled and generation checks.
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    const controller = new AbortController();
    const version = generation.current;
    let reading = false;
    const load = async () => {
      if (reading || pending.current) return;
      reading = true;
      try {
        const result = await loadRemoteMcp(
          AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        );
        if (cancelled || controller.signal.aborted || version !== generation.current) return;
        setInfo(result);
        setError('');
        setUncertain(false);
        blocked.current = false;
      } catch {
        if (!cancelled && !controller.signal.aborted && version === generation.current)
          setError('Could not refresh remote connections. Check status to try again.');
      } finally {
        reading = false;
        if (!cancelled && !controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && !blocked.current) void load();
    }, 2500);
    return () => {
      cancelled = true;
      mounted.current = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [revision]);
  const refresh = () => {
    setLoading(true);
    setRevision((value) => value + 1);
  };
  const change = async (
    path: string,
    method: 'POST' | 'DELETE',
    body: unknown,
    message: string,
  ) => {
    if (pending.current || blocked.current || loading) return;
    pending.current = true;
    const version = ++generation.current;
    const trigger = document.activeElement;
    setBusy(path);
    setError('');
    setSaved('');
    try {
      const result = await changeRemoteMcp(path, method, body);
      if (mounted.current && version === generation.current)
        flushSync(() => {
          setInfo(result);
          setSaved(message);
          setSavedFor(path);
          setRevision((value) => value + 1);
        });
    } catch (cause) {
      if (mounted.current && version === generation.current) {
        blocked.current = true;
        recoverFocus.current =
          trigger instanceof HTMLElement &&
          trigger !== document.body &&
          (document.activeElement === trigger || document.activeElement === document.body);
        flushSync(() => {
          setUncertain(true);
          setError(
            `${cause instanceof Error ? cause.message : 'Request not confirmed.'} Check status before trying another change.`,
          );
        });
      }
    } finally {
      pending.current = false;
      // Render the outcome before resolving: callers move focus by what is on screen next frame.
      if (mounted.current && version === generation.current) flushSync(() => setBusy(''));
    }
  };
  return {
    info,
    error,
    saved,
    savedFor,
    loading,
    busy,
    disabled: loading || !!busy || uncertain,
    refresh,
    change,
  };
};
