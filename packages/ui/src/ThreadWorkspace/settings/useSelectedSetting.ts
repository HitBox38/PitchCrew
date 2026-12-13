import { useMatches, useSearch } from '@tanstack/react-router';

/** Keep the original route matches so editor guards, history and notification links still work. */
export const useSelectedSetting = () => {
  const view = useMatches({ select: (matches) => matches.at(-1)?.staticData.view });
  const section = useSearch({ strict: false, select: (search) => search.section });
  if (view === 'profile' || view === 'skills' || view === 'routines' || view === 'insights')
    return view;
  return section ?? 'general';
};
