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
  const [excludeDefense, setExcludeDefense] = useState(false);

  const locationId = useId();
  const rangeId = useId();
  const titleId = useId();
  const excludeDefenseId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch({ location, rangeMiles, titleFilter, excludeDefense });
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

      <div>
        <input
          id={excludeDefenseId}
          type="checkbox"
          checked={excludeDefense}
          onChange={(e) => setExcludeDefense(e.target.checked)}
          aria-describedby={`${excludeDefenseId}-hint`}
        />
        <label htmlFor={excludeDefenseId}>Exclude defense / military jobs</label>
        {/* Best-effort, not a guarantee (docs/SPEC.md §7) — a small,
            incomplete company-name list plus a text keyword heuristic, so
            it can miss some defense-adjacent jobs and occasionally flag an
            unrelated one. Styled as a caption (smaller, muted, tight to the
            checkbox) so it visually reads as "about that control" rather
            than an unrelated paragraph of body text — the plain <p> it
            started as didn't (caught in manual testing). */}
        <p
          id={`${excludeDefenseId}-hint`}
          style={{
            margin: '0.25rem 0 0 1.6rem',
            fontSize: '0.85em',
            color: 'var(--muted-text-color)',
          }}
        >
          Best-effort filter — may miss some defense-related postings or occasionally exclude an
          unrelated one.
        </p>
      </div>

      {/* Text changes too, not just a visual spinner — an accessible
          equivalent for screen-reader/non-visual users (docs/SPEC.md §8).
          marginTop separates it from the form fields above — without it,
          the exclude-defense hint sat closer to this button than to the
          checkbox it actually describes (flagged in manual testing). */}
      <button type="submit" disabled={isLoading} style={{ marginTop: '1rem' }}>
        {isLoading ? 'Searching…' : 'Search'}
      </button>
    </form>
  );
}
