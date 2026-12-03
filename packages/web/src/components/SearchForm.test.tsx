import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import { SearchForm } from './SearchForm.tsx';

function renderForm(overrides: Partial<ComponentProps<typeof SearchForm>> = {}) {
  return render(<SearchForm onSearch={vi.fn()} {...overrides} />);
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
  it('is expanded by default', () => {
    renderForm();

    expect(screen.getByLabelText(/location/i)).toBeVisible();
    const toggle = screen.getByRole('button', { name: /hide form/i });
    expect(toggle).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });

  it('hides the field inputs, but not the Search button or the toggle itself, when clicked', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole('button', { name: /hide form/i }));

    expect(screen.getByLabelText(/location/i)).not.toBeVisible();
    expect(screen.getByLabelText(/job title filter/i)).not.toBeVisible();
    expect(screen.getByRole('button', { name: /^search$/i })).toBeVisible();
    const toggle = screen.getByRole('button', { name: /show form/i });
    expect(toggle).toBeVisible();
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it('shows the fields again when clicked a second time', async () => {
    const user = userEvent.setup();
    renderForm();

    await user.click(screen.getByRole('button', { name: /hide form/i }));
    await user.click(screen.getByRole('button', { name: /show form/i }));

    expect(screen.getByLabelText(/location/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /hide form/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('points the chevron down while collapsed and up while expanded (standard disclosure convention)', async () => {
    const user = userEvent.setup();
    const { container } = renderForm();
    const chevron = () => container.querySelector('svg')!;

    expect(chevron().style.transform).toBe('rotate(180deg)'); // expanded by default

    await user.click(screen.getByRole('button', { name: /hide form/i }));
    expect(chevron().style.transform).toBe('rotate(0deg)');
  });

  it('re-expands instead of submitting a blank query when collapsed with required fields empty', async () => {
    // A required <input> that isn't rendered (a `display:none` ancestor) is
    // barred from HTML constraint validation, per the HTML Living Standard —
    // the browser's native "please fill out this field" blocking doesn't
    // apply, so handleSubmit has to guard against it explicitly. Submits via
    // a direct `submit` event (not a button click) specifically to bypass
    // jsdom's own native required-field check, which — unlike real browsers —
    // doesn't implement that "not rendered" exemption either, and would
    // otherwise block the submission for an unrelated reason before
    // handleSubmit's own guard is ever exercised.
    const onSearch = vi.fn();
    const user = userEvent.setup();
    renderForm({ onSearch });

    await user.click(screen.getByRole('button', { name: /hide form/i }));
    fireEvent.submit(screen.getByRole('form', { name: /job search/i }));

    expect(onSearch).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/location/i)).toBeVisible();
    expect(screen.getByRole('button', { name: /hide form/i })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('still submits while collapsed when the required fields were already filled in before collapsing', async () => {
    const onSearch = vi.fn();
    const user = userEvent.setup();
    renderForm({ onSearch });

    await user.type(screen.getByLabelText(/location/i), 'San Diego, CA');
    await user.type(screen.getByLabelText(/job title filter/i), 'Software Developer');
    await user.click(screen.getByRole('button', { name: /hide form/i }));
    await user.click(screen.getByRole('button', { name: /^search$/i }));

    expect(onSearch).toHaveBeenCalledWith(
      expect.objectContaining({ location: 'San Diego, CA', titleFilter: 'Software Developer' }),
    );
    // Stays collapsed — a valid resubmit shouldn't force a re-expand.
    expect(screen.getByLabelText(/location/i)).not.toBeVisible();
  });
});
