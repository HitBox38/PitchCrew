import { useEffect, useRef } from 'react';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useThreadFrame } from '../../context.ts';
import { decisionDestination } from './destination.ts';
import { History } from './History.tsx';
import './decisions.css';

export const Decisions = () => {
  const { decision, view } = useSearch({ from: '/inbox' });
  const {
    app: { data, attention, action, working, openCard },
  } = useThreadFrame();
  // Replace once per link. Store updates during navigation must not restart the redirect.
  const navigate = useNavigate();
  const redirected = useRef<string | null>(null);
  useEffect(() => {
    if (view === 'history') {
      redirected.current = null;
      return;
    }
    if (redirected.current === (decision ?? '')) return;
    redirected.current = decision ?? '';
    void navigate({ ...decisionDestination(decision, data, attention), replace: true });
  }, [decision, view, data, attention, navigate]);
  if (view !== 'history') return null;
  return (
    <section className="tw-decisions" aria-label="Decision history">
      <History {...{ data, action, working, onOpen: openCard }} />
    </section>
  );
};
