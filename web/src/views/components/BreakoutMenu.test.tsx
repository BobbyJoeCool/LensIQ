/** The chart Break out menu (#81): adding a break-out, picking categories, editing and removing parts. */
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ChartBreakout } from '@lensiq/shared';
import { BreakoutMenu } from './BreakoutMenu';
import { columns, rows } from '../fixtures';

/**
 * Renders the menu with its own state, like the view toolbar does, and opens it.
 * @param x The x-axis column ID.
 * @returns A function reading the latest saved break-outs.
 */
function renderMenu(x = 'stat', initial: ChartBreakout[] = []) {
  let latest: ChartBreakout[] = initial;
  /**
   * Holds the break-outs in state.
   * @returns The menu.
   */
  function Host() {
    const [breakouts, setBreakouts] = useState<ChartBreakout[]>(initial);
    latest = breakouts;
    return <BreakoutMenu xColumn={columns.find((c) => c.id === x) ?? null} columns={columns} rows={rows} breakouts={breakouts} onChange={setBreakouts} />;
  }
  render(<Host />);
  fireEvent.click(screen.getByRole('button', { name: /^Break out/ }));
  return () => latest;
}

describe('BreakoutMenu', () => {
  it('adds a break-out, picks categories, names parts and edits their conditions', () => {
    const saved = renderMenu();
    fireEvent.click(screen.getByRole('button', { name: '+ Add break-out' }));
    const cats = screen.getByRole('group', { name: 'Categories to split' });
    fireEvent.click(within(cats).getByRole('checkbox', { name: 'Applied' }));
    expect(within(cats).getByRole('checkbox', { name: 'Applied' })).toBeChecked();
    expect(saved()[0]!.categories).toEqual(['s1']);

    const part1 = screen.getByRole('group', { name: 'Part 1' });
    fireEvent.change(within(part1).getByRole('textbox', { name: 'Part name' }), { target: { value: 'Recent' } });
    expect(saved()[0]!.parts[0]!.name).toBe('Recent');
    expect(saved()[0]!.parts[0]!.filters).toHaveLength(1); // starts with one condition

    fireEvent.click(screen.getByRole('button', { name: '+ Add part' }));
    const part2 = screen.getByRole('group', { name: 'Part 2' });
    fireEvent.click(within(part2).getByRole('button', { name: 'Remove filter' }));
    expect(within(part2).getByText(/takes every row/)).toBeInTheDocument();
    fireEvent.click(within(part2).getByRole('button', { name: 'Move part up' }));
    expect(saved()[0]!.parts.map((p) => p.name)).toEqual(['Part 2', 'Recent']);

    fireEvent.click(within(screen.getByRole('group', { name: 'Part 1' })).getByRole('button', { name: 'Remove part' }));
    expect(saved()[0]!.parts.map((p) => p.name)).toEqual(['Recent']);
    fireEvent.click(screen.getByRole('button', { name: 'Remove break-out' }));
    expect(saved()).toEqual([]);
  });

  it('offers checkbox and text values as categories, and explains when there is nothing to split', () => {
    renderMenu('rem');
    fireEvent.click(screen.getByRole('button', { name: '+ Add break-out' }));
    expect(within(screen.getByRole('group', { name: 'Categories to split' })).getAllByRole('checkbox').map((c) => c.parentElement!.textContent)).toEqual(['Remote', 'Not remote']);
  });

  it('asks for a non-date x-axis', () => {
    renderMenu('appl');
    expect(screen.getByText(/non-date property/)).toBeInTheDocument();
  });

  it('still lists saved break-outs so they can be removed when the axis has nothing to split (Codex review on #83)', () => {
    const saved = renderMenu('appl', [{ id: 'b', categories: ['s1'], parts: [{ id: 'p', name: 'Recent', filters: [], filterMode: 'and' }] }]);
    expect(screen.getByText(/Saved break-outs do nothing on this axis/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Add break-out' })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Categories to split' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove break-out' }));
    expect(saved()).toEqual([]);
  });
});
