import { useState } from 'react';
import type { SearchQuery } from '@jobs-by-map/shared';
import { SearchForm } from './components/SearchForm.tsx';
import { ResultsList } from './components/ResultsList.tsx';
import { ResultsMap } from './components/ResultsMap.tsx';
import { SAMPLE_COMPANIES, SAMPLE_QUERY_CENTER } from './sampleData.ts';

function App() {
  const [highlightedCompany, setHighlightedCompany] = useState<string | null>(null);

  // TODO: replace sample data with a real fetch to the server's /api/search
  // endpoint (currently a 501 stub — see packages/server/src/app.ts) once the
  // matching pipeline (docs/SPEC.md §5, §7) is implemented.
  function handleSearch(query: SearchQuery) {
    console.log('TODO: wire up to /api/search', query);
  }

  return (
    <main>
      <h1>Jobs by Map</h1>
      <SearchForm onSearch={handleSearch} />

      <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
        <section style={{ flex: '1 1 40%' }} aria-label="Results list">
          <ResultsList
            companies={SAMPLE_COMPANIES}
            highlightedCompany={highlightedCompany}
            onHighlight={setHighlightedCompany}
          />
        </section>
        <section style={{ flex: '1 1 60%', minHeight: '480px' }} aria-label="Results map">
          <ResultsMap
            companies={SAMPLE_COMPANIES}
            center={SAMPLE_QUERY_CENTER}
            highlightedCompany={highlightedCompany}
          />
        </section>
      </div>
    </main>
  );
}

export default App;
