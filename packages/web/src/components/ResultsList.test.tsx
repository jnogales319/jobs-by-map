import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Company } from '@jobs-by-map/shared';
import { ResultsList } from './ResultsList.tsx';

const SAMPLE_COMPANY: Company = {
  name: 'Leidos',
  careersPageUrl: 'https://example.com/apply/1',
  offices: [],
  matchedJobs: [
    {
      title: 'Software Engineer',
      workArrangement: 'onsite',
      applyUrl: 'https://example.com/apply/1',
    },
  ],
  distanceMiles: 3.2,
};

describe('ResultsList — "Load more" (docs/SPEC.md §7)', () => {
  it('does not render a "Load more" control when hasMore is false', () => {
    render(
      <ResultsList
        companies={[SAMPLE_COMPANY]}
        highlightedCompany={null}
        onHighlight={vi.fn()}
        hasMore={false}
        onLoadMore={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });

  it('renders an enabled "Load more" button when hasMore is true', () => {
    render(
      <ResultsList
        companies={[SAMPLE_COMPANY]}
        highlightedCompany={null}
        onHighlight={vi.fn()}
        hasMore={true}
        onLoadMore={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /^load more$/i })).toBeEnabled();
  });

  it('calls onLoadMore when clicked', async () => {
    const onLoadMore = vi.fn();
    const user = userEvent.setup();
    render(
      <ResultsList
        companies={[SAMPLE_COMPANY]}
        highlightedCompany={null}
        onHighlight={vi.fn()}
        hasMore={true}
        onLoadMore={onLoadMore}
      />,
    );

    await user.click(screen.getByRole('button', { name: /^load more$/i }));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
  });

  it('disables and relabels the button while a load-more request is in flight', () => {
    render(
      <ResultsList
        companies={[SAMPLE_COMPANY]}
        highlightedCompany={null}
        onHighlight={vi.fn()}
        hasMore={true}
        isLoadingMore={true}
        onLoadMore={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /loading more/i })).toBeDisabled();
  });

  it('does not render "Load more" without an onLoadMore handler, even if hasMore is true', () => {
    render(
      <ResultsList
        companies={[SAMPLE_COMPANY]}
        highlightedCompany={null}
        onHighlight={vi.fn()}
        hasMore={true}
      />,
    );

    expect(screen.queryByRole('button', { name: /load more/i })).not.toBeInTheDocument();
  });
});
