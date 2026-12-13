import { Search } from 'lucide-react';
import { Input } from '@pitchcrew/design-system/input';
import { Button } from '@pitchcrew/design-system/button';
import { useNavigate } from '@tanstack/react-router';
type Props = { summary: string; changes: number; query: string; setQuery: (text: string) => void };
export const CrewFilter = ({ summary, changes, query, setQuery }: Props) => {
  const navigate = useNavigate({ from: '/crew' });
  return (
    <div className="tw-tool-line tw-crew-filter">
      <label className="search-input">
        <Search size={14} aria-hidden="true" />
        <Input
          type="search"
          aria-label="Find an agent"
          value={query}
          placeholder="Filter agents by name or runtime"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>
      <output className="quiet">{summary}</output>
      {changes > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void navigate({ search: { updates: true } })}
        >
          Review changes · {changes}
        </Button>
      )}
    </div>
  );
};
