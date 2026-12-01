import { useId, useState, type FormEvent } from 'react';
import type { SearchQuery } from '@jobs-by-map/shared';

const DEFAULT_RANGE_MILES = 25; // docs/SPEC.md §4

interface SearchFormProps {
  onSearch: (query: SearchQuery) => void;
  /** Disables the form and swaps the button label while a search is in flight. */
  isLoading?: boolean;
}

export function SearchForm({ onSearch, isLoading = false }: SearchFormProps) {
  const [location, setLocation] = useState('');
  const [rangeMiles, setRangeMiles] = useState(DEFAULT_RANGE_MILES);
  const [titleFilter, setTitleFilter] = useState('');

  const locationId = useId();
  const rangeId = useId();
  const titleId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch({ location, rangeMiles, titleFilter });
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Job search">
      <div>
        <label htmlFor={locationId}>Location (address, city, or ZIP)</label>
        <input
          id={locationId}
          type="text"
          required
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="San Diego, CA"
        />
      </div>

      <div>
        <label htmlFor={rangeId}>Range (miles)</label>
        <input
          id={rangeId}
          type="number"
          min={1}
          max={500}
          value={rangeMiles}
          onChange={(e) => setRangeMiles(Number(e.target.value))}
        />
      </div>

      <div>
        <label htmlFor={titleId}>Job title filter</label>
        <input
          id={titleId}
          type="text"
          required
          value={titleFilter}
          onChange={(e) => setTitleFilter(e.target.value)}
          placeholder="Software Developer"
        />
      </div>

      {/* Text changes too, not just a visual spinner — an accessible
          equivalent for screen-reader/non-visual users (docs/SPEC.md §8). */}
      <button type="submit" disabled={isLoading}>
        {isLoading ? 'Searching…' : 'Search'}
      </button>
    </form>
  );
}
