import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SearchForm } from './SearchForm.tsx';

describe('SearchForm', () => {
  it('exposes every input via an accessible label', () => {
    render(<SearchForm onSearch={vi.fn()} />);

    // Accessible-name queries double as an a11y check: if a label/input
    // association breaks, these queries fail (docs/SPEC.md §8).
    expect(screen.getByLabelText(/location/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/range/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/job title filter/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/exclude defense/i)).toBeInTheDocument();
  });

  it('defaults range to 25 miles, per docs/SPEC.md §4', () => {
    render(<SearchForm onSearch={vi.fn()} />);
    expect(screen.getByLabelText(/range/i)).toHaveValue(25);
  });

  it('defaults the exclude-defense checkbox to unchecked (off by default)', () => {
    render(<SearchForm onSearch={vi.fn()} />);
    expect(screen.getByLabelText(/exclude defense/i)).not.toBeChecked();
  });

  it('calls onSearch with the entered values on submit', async () => {
    const onSearch = vi.fn();
    const user = userEvent.setup();
    render(<SearchForm onSearch={onSearch} />);

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.clear(screen.getByLabelText(/range/i));
    await user.type(screen.getByLabelText(/range/i), '10');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByRole('button', { name: /search/i }));

    expect(onSearch).toHaveBeenCalledWith({
      location: 'San Diego, CA',
      rangeMiles: 10,
      titleFilter: 'Software Developer',
      excludeDefense: false,
    });
  });

  it('includes excludeDefense: true when the checkbox is checked', async () => {
    const onSearch = vi.fn();
    const user = userEvent.setup();
    render(<SearchForm onSearch={onSearch} />);

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByLabelText(/exclude defense/i));
    await user.click(screen.getByRole('button', { name: /search/i }));

    expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({ excludeDefense: true }));
  });

  it('pre-fills every field from initialQuery (e.g. a cached prior-visit search)', () => {
    render(
      <SearchForm
        onSearch={vi.fn()}
        initialQuery={{
          location: 'Austin, TX',
          rangeMiles: 50,
          titleFilter: 'Data Engineer',
          excludeDefense: true,
        }}
      />,
    );

    expect(screen.getByLabelText(/location/i)).toHaveValue('Austin, TX');
    expect(screen.getByLabelText(/range/i)).toHaveValue(50);
    expect(screen.getByLabelText(/job title filter/i)).toHaveValue('Data Engineer');
    expect(screen.getByLabelText(/exclude defense/i)).toBeChecked();
  });
});
