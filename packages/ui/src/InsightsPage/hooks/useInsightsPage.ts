import { useWorkspaceStore } from '@/WorkspaceStore/index.ts';
import { applicationInsights } from '@pitchcrew/core/insights';
import { useNavigate, useSearch } from '@tanstack/react-router';
import { useMemo } from 'react';
import { boardTags, filteredLessons, insightsFilter } from '../helpers.ts';
import { packetUsage } from '../packet-usage.ts';
import type { ChangeSearch } from '../types.ts';

export const useInsightsPage = () => {
  const cards = useWorkspaceStore((state) => state.data?.cards);
  const profile = useWorkspaceStore((state) => state.data?.profile);
  const skills = useWorkspaceStore((state) => state.data?.skills);
  const runs = useWorkspaceStore((state) => state.data?.runs);
  const roles = useWorkspaceStore((state) => state.data?.roles);
  const search = useSearch({ from: '/insights' });
  const navigate = useNavigate({ from: '/insights' });
  const insights = useMemo(
    () => (cards ? applicationInsights(cards, insightsFilter(search)) : null),
    [cards, search],
  );
  const lessons = useMemo(() => filteredLessons(cards ?? [], search), [cards, search]);
  const usage = useMemo(
    () =>
      packetUsage(
        cards ?? [],
        profile ?? [],
        skills ?? [],
        insightsFilter(search),
        runs ?? [],
        roles ?? [],
      ),
    [cards, profile, skills, search, runs, roles],
  );
  const tags = useMemo(() => boardTags(cards ?? []), [cards]);
  const change: ChangeSearch = (patch) => {
    void navigate({ search: (previous) => ({ ...previous, ...patch }), replace: true });
  };
  const filtered = Boolean(search.tag || search.from || search.to);
  return { cards, search, insights, usage, lessons, tags, change, filtered };
};
