import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { SearchForm } from './SearchForm.tsx';

// isFormCollapsed/onToggleFormCollapsed are required props (App always
// supplies them) but irrelevant to most of these tests — default them to
// "expanded, no-op" so each test only overrides what it actually cares about.
function renderForm(overrides: Partial<ComponentProps<typeof SearchForm>> = {}) {
  return render(
    <SearchForm
      onSearch={vi.fn()}
      isFormCollapsed={false}
      onToggleFormCollapsed={vi.fn()}
      {...overrides}
    />,
  );
}

describe('SearchForm', () => {
  it('exposes every input via an accessible label', () => {
    renderForm();

    // Accessible-name queries double as an a11y check: if a label/input
    // association breaks, these queries fail (docs/SPEC.md §8).
    expect(screen.getByLabelText(/location/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/range/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/job title filter/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/exclude defense/i)).toBeInTheDocument();
  });

  it('defaults range to 25 miles, per docs/SPEC.md §4', () => {
    renderForm();
    expect(screen.getByLabelText(/range/i)).toHaveValue(25);
  });

  it('defaults the exclude-defense checkbox to unchecked (off by default)', () => {
    renderForm();
    expect(screen.getByLabelText(/exclude defense/i)).not.toBeChecked();
  });

  it('calls onSearch with the entered values on submit', async () => {
    const onSearch = vi.fn();
    const user = userEvent.setup();
    renderForm({ onSearch });

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.clear(screen.getByLabelText(/range/i));
    await user.type(screen.getByLabelText(/range/i), '10');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByRole('button', { name: /^search$/i }));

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
    renderForm({ onSearch });

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByLabelText(/exclude defense/i));
    await user.click(screen.getByRole('button', { name: /^search$/i }));

    expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({ excludeDefense: true }));
  });

  it('pre-fills every field from initialQuery (e.g. a cached prior-visit search)', () => {
    renderForm({
      initialQuery: {
        location: 'Austin, TX',
        rangeMiles: 50,
        titleFilter: 'Data Engineer',
        excludeDefense: true,
      },
    });

    expect(screen.getByLabelText(/location/i)).toHaveValue('Austin, TX');
    expect(screen.getByLabelText(/range/i)).toHaveValue(50);
    expect(screen.getByLabelText(/job title filter/i)).toHaveValue('Data Engineer');
    expect(screen.getByLabelText(/exclude defense/i)).toBeChecked();
  });
});

describe('SearchForm — collapse toggle (docs/SPEC.md: form+results often exceeding one screen)', () => {
  it('hides the field inputs, but not the Search button or the toggle itself, when collapsed', () => {
    renderForm({ isFormCollapsed: true });

    expect(screen.getByLabelText(/location/i)).not.toBeVisible();
    expect(screen.getByLabelText(/job title filter/i)).not.toBeVisible();
    expect(screen.getByRole('button', { name: /^search$/i })).toBeVisible();
    expect(screen.getByRole('button', { name: /show form/i })).toBeVisible();
  });

  it('shows the field inputs when expanded', () => {
    renderForm({ isFormCollapsed: false });

    expect(screen.getByLabelText(/location/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /hide form/i })).toBeVisible();
  });

  it('calls onToggleFormCollapsed when the toggle is clicked, regardless of current state', async () => {
    const onToggleFormCollapsed = vi.fn();
    const user = userEvent.setup();
    renderForm({ isFormCollapsed: false, onToggleFormCollapsed });

    await user.click(screen.getByRole('button', { name: /hide form/i }));
    expect(onToggleFormCollapsed).toHaveBeenCalledTimes(1);
  });

  it('reflects collapse state via aria-expanded', () => {
    const { rerender } = renderForm({ isFormCollapsed: false });
    expect(screen.getByRole('button', { name: /hide form/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );

    rerender(
      <SearchForm onSearch={vi.fn()} isFormCollapsed={true} onToggleFormCollapsed={vi.fn()} />,
    );
    expect(screen.getByRole('button', { name: /show form/i })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('points the chevron down while collapsed and up while expanded (standard disclosure convention)', () => {
    const { rerender, container } = renderForm({ isFormCollapsed: true });
    const chevron = () => container.querySelector('svg')!;

    expect(chevron().style.transform).toBe('rotate(0deg)');

    rerender(
      <SearchForm onSearch={vi.fn()} isFormCollapsed={false} onToggleFormCollapsed={vi.fn()} />,
    );
    expect(chevron().style.transform).toBe('rotate(180deg)');
  });
});
