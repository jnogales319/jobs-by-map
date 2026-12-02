import { useId, useState, type CSSProperties, type FormEvent } from 'react';
import type { SearchQuery } from '@jobs-by-map/shared';

const DEFAULT_RANGE_MILES = 25; // docs/SPEC.md §4

// Two-column grid (chosen from a set of layout mockups over labels/inputs
// running directly into each other, flagged in manual testing). Location
// spans both columns as the one primary field; Range and Job title filter
// share a row below it. The narrow first column is sized for Range
// specifically — three digits (max 500, validated server-side too) is as
// wide as that field will ever need to be, so it shouldn't share Job title
// filter's much wider column.
const formGridStyle: CSSProperties = {
  display: 'grid',
  gridTemplateColumns: '7rem 1fr',
  gap: '0.8rem 1rem',
  maxWidth: '28rem',
};

const fieldStyle: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '0.3rem',
};

const spanBothColumns: CSSProperties = { gridColumn: '1 / -1' };

// Fills its grid cell rather than relying on each input type's own
// (inconsistent) natural width.
const inputStyle: CSSProperties = { width: '100%' };

interface SearchFormProps {
  onSearch: (query: SearchQuery) => void;
  /** Disables the form and swaps the button label while a search is in flight. */
  isLoading?: boolean;
  /**
   * Pre-fills the form from a previously-run (possibly cached-from-a-prior-
   * visit) query. Read only at mount — App has one value for this by the
   * time SearchForm first renders, so a later change wouldn't have
   * anywhere to come from.
   */
  initialQuery?: SearchQuery;
}

export function SearchForm({ onSearch, isLoading = false, initialQuery }: SearchFormProps) {
  const [location, setLocation] = useState(initialQuery?.location ?? '');
  const [rangeMiles, setRangeMiles] = useState(initialQuery?.rangeMiles ?? DEFAULT_RANGE_MILES);
  const [titleFilter, setTitleFilter] = useState(initialQuery?.titleFilter ?? '');
  const [excludeDefense, setExcludeDefense] = useState(initialQuery?.excludeDefense ?? false);

  const locationId = useId();
  const rangeId = useId();
  const titleId = useId();
  const excludeDefenseId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSearch({ location, rangeMiles, titleFilter, excludeDefense });
  }

  return (
    <form onSubmit={handleSubmit} aria-label="Job search" style={formGridStyle}>
      <div style={{ ...fieldStyle, ...spanBothColumns }}>
        <label htmlFor={locationId}>Location (address, city, or ZIP)</label>
        <input
          id={locationId}
          type="text"
          required
          value={location}
          onChange={(e) => setLocation(e.target.value)}
          placeholder="San Diego, CA"
          style={inputStyle}
        />
      </div>

      <div style={fieldStyle}>
        <label htmlFor={rangeId}>Range (miles)</label>
        <input
          id={rangeId}
          type="number"
          min={1}
          max={500}
          value={rangeMiles}
          onChange={(e) => setRangeMiles(Number(e.target.value))}
          style={inputStyle}
        />
      </div>

      <div style={fieldStyle}>
        <label htmlFor={titleId}>Job title filter</label>
        <input
          id={titleId}
          type="text"
          required
          value={titleFilter}
          onChange={(e) => setTitleFilter(e.target.value)}
          placeholder="Software Developer"
          style={inputStyle}
        />
      </div>

      <div style={{ ...fieldStyle, ...spanBothColumns, gap: '0.4rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
          <input
            id={excludeDefenseId}
            type="checkbox"
            checked={excludeDefense}
            onChange={(e) => setExcludeDefense(e.target.checked)}
            aria-describedby={`${excludeDefenseId}-hint`}
          />
          <label htmlFor={excludeDefenseId}>Exclude defense / military jobs</label>
        </div>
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
            margin: 0,
            marginLeft: '1.6rem',
            fontSize: '0.85em',
            color: 'var(--muted-text-color)',
          }}
        >
          Best-effort filter — may miss some defense-related postings or occasionally exclude an
          unrelated one.
        </p>
      </div>

      {/* Text changes too, not just a visual spinner — an accessible
          equivalent for screen-reader/non-visual users (docs/SPEC.md §8). */}
      <button
        type="submit"
        disabled={isLoading}
        style={{ ...spanBothColumns, width: 'max-content' }}
      >
        {isLoading ? 'Searching…' : 'Search'}
      </button>
    </form>
  );
}
