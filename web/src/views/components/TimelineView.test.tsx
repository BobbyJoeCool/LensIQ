import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { CellValue, Column, Row, RowsResponse, TimelineConfig, View } from '@lensiq/shared';
import { api } from '../../api';
import { brokenOverlays, cleanConfig, referencedColumns } from '../ViewHost';
import { TimelineView } from './TimelineView';
import { OverlaySettings, TimelineSettings } from './TimelineSettings';

const columns: Column[] = [
  { id: 'title', name: 'Era', type: 'title' },
  { id: 'start', name: 'Start Year', type: 'number' },
  { id: 'end', name: 'End Year', type: 'number' },
  { id: 'team', name: 'Team', type: 'relation', relatedDataSourceId: 'teams' },
  { id: 'note', name: 'Marker', type: 'rich_text' },
];
const text = (value: string): CellValue => ({ kind: 'text', value });
const row = (id: string, title: string, start: number | null, end: number | null, team: string, note = ''): Row => ({
  id,
  url: '',
  lastEditedTime: '',
  cells: {
    title: text(title),
    start: { kind: 'number', value: start },
    end: { kind: 'number', value: end },
    team: { kind: 'relation', value: [team], hasMore: false },
    note: text(note),
  },
});
const rows = [row('e1', 'Riverton Hawks', 1920, 1959, 't1'), row('e2', 'Lakeside Hawks', 1960, null, 't1', 'Moved'), row('e3', 'Port Bears', 1933, 1969, 't2'), row('e4', 'Ghosts', null, null, 't3')];

const config: TimelineConfig = {
  filters: [],
  filterMode: 'and',
  sorts: [],
  start: 'start',
  end: 'end',
  numberScale: 'whole',
  laneBy: 'team',
  laneOrder: null,
  label: [],
  color: null,
  marker: 'note',
  overlays: [],
  markerOverlap: 'stack',
  range: { from: null, to: null },
};

const gameColumns: Column[] = [
  { id: 'title', name: 'Game', type: 'title' },
  { id: 'season', name: 'Season', type: 'number' },
  { id: 'winner', name: 'Winner', type: 'relation', relatedDataSourceId: 'teams' },
  { id: 'loser', name: 'Loser', type: 'relation', relatedDataSourceId: 'teams' },
];
const games: RowsResponse = {
  database: { id: 'games', databaseId: 'games', name: 'Games', lastSyncedAt: null, rowCount: 1, folderId: null, schema: { columns: gameColumns } },
  rows: [
    {
      id: 'g1',
      url: '',
      lastEditedTime: '',
      cells: {
        title: text('Final 1950'),
        season: { kind: 'number', value: 1950 },
        winner: { kind: 'relation', value: ['t1'], hasMore: false },
        loser: { kind: 'relation', value: ['t2'], hasMore: false },
      },
    },
  ],
};
const overlay = {
  id: 'o1',
  databaseId: 'games',
  at: 'season',
  lanes: [
    { columnId: 'winner', style: 'filled' as const },
    { columnId: 'loser', style: 'hollow' as const },
  ],
  label: ['title'],
  colorBy: null,
  filters: [],
  filterMode: 'and' as const,
};

function renderTimeline(c: TimelineConfig = config, onOpenRow = vi.fn(), gameData: RowsResponse = games, onZoom?: (z: TimelineConfig['zoom']) => void) {
  vi.spyOn(api, 'relationOptions').mockResolvedValue({
    available: true,
    options: [
      { id: 't1', title: 'Hawks' },
      { id: 't2', title: 'Bears' },
    ],
  });
  vi.spyOn(api, 'getRows').mockImplementation(async (id) => {
    if (id === 'games') return gameData;
    throw new Error('No connected database with that ID.');
  });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <TimelineView databaseId="eras" columns={columns} rows={rows} config={c} onOpenRow={onOpenRow} onZoom={onZoom} />
    </QueryClientProvider>,
  );
  return onOpenRow;
}

afterEach(() => vi.restoreAllMocks());

/** Lane titles arrive from the relation query; wait for them so the bars have settled. */
const lanesLoaded = () => waitFor(() => expect(screen.getByRole('list', { name: 'Lanes' })).toHaveTextContent('BearsHawks'));

describe('TimelineView', () => {
  it('draws one lane per related page, titled from the relation, with a bar per era', async () => {
    renderTimeline();
    const lanes = screen.getByRole('list', { name: 'Lanes' });
    await waitFor(() => expect(within(lanes).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Bears', 'Hawks']));
    expect(screen.getAllByTestId('timeline-bar').map((b) => b.getAttribute('aria-label'))).toEqual([
      'Port Bears, 1933–1969, Bears',
      'Riverton Hawks, 1920–1959, Hawks',
      'Lakeside Hawks, 1960–present, Hawks',
    ]);
    expect(screen.getAllByTestId('timeline-change-marker')).toHaveLength(1);
    expect(screen.getByText('1 row has no Start Year.')).toBeInTheDocument();
  });

  it('keeps a point bar at the end of the axis inside the chart', async () => {
    const points = [row('p1', 'Five', 5, 5, 't1'), row('p2', 'Six', 6, 6, 't1')];
    vi.spyOn(api, 'relationOptions').mockResolvedValue({ available: true, options: [{ id: 't1', title: 'Hawks' }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TimelineView databaseId="eras" columns={columns} rows={points} config={{ ...config, numberScale: 'decimal', marker: null }} onOpenRow={vi.fn()} />
      </QueryClientProvider>,
    );
    const bars = await screen.findAllByTestId('timeline-bar');
    expect(bars).toHaveLength(2);
    for (const bar of bars) {
      const rect = bar.querySelector('rect')!;
      const chartW = Number(bar.closest('svg')!.getAttribute('width'));
      const x = Number(rect.getAttribute('x'));
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + Number(rect.getAttribute('width'))).toBeLessThanOrEqual(chartW);
    }
  });

  it('clips bars a range cuts through at the axis ends instead of shifting them', async () => {
    const cut = [row('c1', 'Early', 0, 6, 't1'), row('c2', 'Late', 8, 12, 't1')];
    vi.spyOn(api, 'relationOptions').mockResolvedValue({ available: true, options: [{ id: 't1', title: 'Hawks' }] });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <TimelineView databaseId="eras" columns={columns} rows={cut} config={{ ...config, numberScale: 'decimal', marker: null, range: { from: 5, to: 10 } }} onOpenRow={vi.fn()} />
      </QueryClientProvider>,
    );
    const bars = await screen.findAllByTestId('timeline-bar');
    const chartW = Number(bars[0]!.closest('svg')!.getAttribute('width'));
    const box = (i: number) => {
      const r = bars[i]!.querySelector('rect')!;
      const x = Number(r.getAttribute('x'));
      return [x / chartW, (x + Number(r.getAttribute('width'))) / chartW];
    };
    // Domain 5–10: "Early" (0–6) covers 0 to 0.2 of the width; "Late" (8–12) covers 0.6 to 1.
    expect(box(0)[0]).toBeCloseTo(0, 2);
    expect(box(0)[1]).toBeCloseTo(0.2, 2);
    expect(box(1)[0]).toBeCloseTo(0.6, 2);
    expect(box(1)[1]).toBeCloseTo(1, 2);
  });

  it('opens a row when its bar is clicked or activated with the keyboard', async () => {
    const onOpenRow = renderTimeline();
    await lanesLoaded();
    const bar = await screen.findByRole('button', { name: /^Riverton Hawks/ });
    await userEvent.click(bar);
    expect(onOpenRow).toHaveBeenCalledWith('e1');
    screen.getByRole('button', { name: /^Port Bears/ }).focus();
    await userEvent.keyboard('{Enter}');
    expect(onOpenRow).toHaveBeenLastCalledWith('e3');
  });

  it('shows details on hover', async () => {
    renderTimeline();
    await lanesLoaded();
    await userEvent.hover(await screen.findByRole('button', { name: /^Lakeside Hawks/ }));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Lakeside Hawks1960–present');
    expect(screen.getByRole('tooltip')).toHaveTextContent('◆ Moved');
  });

  it('places overlay markers on the winner and loser lanes, with a legend', async () => {
    renderTimeline({ ...config, overlays: [overlay] });
    await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(2));
    expect(screen.getAllByTestId('timeline-marker').map((m) => [m.getAttribute('aria-label'), m.getAttribute('data-style')])).toEqual([
      ['Final 1950, 1950, Loser: Bears', 'hollow'],
      ['Final 1950, 1950, Winner: Hawks', 'filled'],
    ]);
    const legend = screen.getByRole('list', { name: 'Timeline legend' });
    expect(within(legend).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Loser', 'Winner', 'Marker']);
    // Tapping a marker pins its details.
    await userEvent.click(screen.getAllByTestId('timeline-marker')[1]!);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Final 1950');
    expect(screen.getByRole('tooltip')).toHaveTextContent('1950 · Winner');
  });

  describe('markers at the same spot', () => {
    // Two 1950 games won by the Hawks: both markers land on the same spot of the Hawks lane.
    const twoGames: RowsResponse = {
      ...games,
      rows: [games.rows[0]!, { ...games.rows[0]!, id: 'g2', cells: { ...games.rows[0]!.cells, title: text('Cup 1950') } }],
    };
    const winners = { ...overlay, lanes: [{ columnId: 'winner', style: 'filled' as const }] };
    const centers = () =>
      screen.getAllByTestId('timeline-marker').map((m) => {
        const dot = m.querySelectorAll('circle')[2]!;
        return [Number(dot.getAttribute('cx')), Number(dot.getAttribute('cy'))];
      });

    it('stacks them vertically by default', async () => {
      renderTimeline({ ...config, overlays: [winners] }, vi.fn(), twoGames);
      await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(2));
      const [a, b] = centers();
      expect(a![0]).toBe(b![0]);
      expect(a![1]).not.toBe(b![1]);
    });

    it('makes the lane tall enough for a stack of five, with the lane names keeping pace', async () => {
      const five: RowsResponse = { ...games, rows: Array.from({ length: 5 }, (_, i) => ({ ...games.rows[0]!, id: `g${i}`, cells: { ...games.rows[0]!.cells, title: text(`Game ${i}`) } })) };
      renderTimeline({ ...config, overlays: [winners] }, vi.fn(), five);
      await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(5));
      const svg = screen.getByRole('group', { name: /^Timeline by/ });
      const height = Number(svg.getAttribute('height'));
      const ys = centers().map(([, y]) => y!);
      expect(new Set(ys).size).toBe(5);
      for (const y of ys) {
        expect(y - 7).toBeGreaterThanOrEqual(0);
        expect(y + 7).toBeLessThanOrEqual(height);
      }
      const laneHeights = within(screen.getByRole('list', { name: 'Lanes' }))
        .getAllByRole('listitem')
        .reduce((sum, li) => sum + parseFloat(li.style.height), 0);
      expect(laneHeights).toBe(height);
    });

    it('can put them side by side', async () => {
      renderTimeline({ ...config, overlays: [winners], markerOverlap: 'side' }, vi.fn(), twoGames);
      await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(2));
      const [a, b] = centers();
      expect(a![1]).toBe(b![1]);
      expect(a![0]).not.toBe(b![0]);
    });

    it('keeps a side-by-side group inside the chart at the axis start', async () => {
      // Five games in 1920, the first year on the axis: the group would spill past the left edge.
      const early: RowsResponse = {
        ...games,
        rows: Array.from({ length: 5 }, (_, i) => ({ ...games.rows[0]!, id: `g${i}`, cells: { ...games.rows[0]!.cells, title: text(`Game ${i}`), season: { kind: 'number' as const, value: 1920 } } })),
      };
      renderTimeline({ ...config, overlays: [winners], markerOverlap: 'side' }, vi.fn(), early);
      await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(5));
      const width = Number(screen.getByRole('group', { name: /^Timeline by/ }).getAttribute('width'));
      const xs = centers().map(([x]) => x!);
      expect(new Set(xs).size).toBe(5);
      for (const x of xs) {
        expect(x - 7).toBeGreaterThanOrEqual(0);
        expect(x + 7).toBeLessThanOrEqual(width);
      }
      // Spacing between neighbours is kept.
      const sorted = [...xs].sort((p, q) => p - q);
      for (let i = 1; i < sorted.length; i++) expect(sorted[i]! - sorted[i - 1]!).toBeCloseTo(12, 6);
    });

    it('can group them into one marker that lists every event', async () => {
      renderTimeline({ ...config, overlays: [winners], markerOverlap: 'group' }, vi.fn(), twoGames);
      await waitFor(() => expect(screen.getAllByTestId('timeline-marker')).toHaveLength(1));
      const marker = screen.getByTestId('timeline-marker');
      expect(marker).toHaveAttribute('aria-label', '2 events at 1950: Final 1950; Cup 1950: Hawks');
      expect(within(marker).getByText('2')).toBeInTheDocument();
      await userEvent.click(marker);
      expect(screen.getByRole('tooltip')).toHaveTextContent('Final 1950');
      expect(screen.getByRole('tooltip')).toHaveTextContent('Cup 1950');
    });
  });

  it('says when an overlay database is not connected', async () => {
    renderTimeline({ ...config, overlays: [{ ...overlay, databaseId: 'gone' }] });
    expect(await screen.findByText(/An overlay’s database isn’t connected/)).toBeInTheDocument();
  });

  it('asks for a start property when none is set, and says when nothing is in range', async () => {
    renderTimeline({ ...config, start: null });
    expect(screen.getByText(/Choose a start property/)).toBeInTheDocument();
  });

  it('says when nothing falls in the chosen range', () => {
    renderTimeline({ ...config, range: { from: 1800, to: 1810 } });
    expect(screen.getByText('Nothing to show in this range.')).toBeInTheDocument();
  });
});

describe('TimelineSettings', () => {
  it('offers number and date columns for start and end, and the number scale', async () => {
    const onChange = vi.fn();
    render(<TimelineSettings columns={columns} rows={rows} config={config} onChange={onChange} />);
    await userEvent.click(screen.getByRole('button', { name: 'Timeline settings' }));
    const start = screen.getByLabelText('Start');
    expect([...start.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Choose a property', 'Start Year', 'End Year']);
    await userEvent.selectOptions(screen.getByLabelText('Numbers are'), 'decimal');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ numberScale: 'decimal' }));
    await userEvent.type(screen.getByLabelText('From year'), '1950');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ range: { from: 1950, to: null } }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Era' }));
    // The parent never re-rendered with the new settings: each change still builds on the one before.
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ numberScale: 'decimal', range: { from: 1950, to: null }, label: ['title'] }));
  });
});

describe('OverlaySettings', () => {
  it('sets how markers at the same spot are drawn, once there is an overlay', async () => {
    vi.spyOn(api, 'listDatabases').mockResolvedValue([]);
    vi.spyOn(api, 'getRows').mockResolvedValue(games);
    const onChange = vi.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <OverlaySettings databaseId="eras" config={config} onChange={onChange} />
      </QueryClientProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Overlays' }));
    expect(screen.queryByLabelText('Markers at the same spot')).toBeNull();
    rerender(
      <QueryClientProvider client={client}>
        <OverlaySettings databaseId="eras" config={{ ...config, overlays: [overlay] }} onChange={onChange} />
      </QueryClientProvider>,
    );
    const select = screen.getByLabelText('Markers at the same spot');
    expect(select).toHaveValue('stack');
    await userEvent.selectOptions(select, 'group');
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ markerOverlap: 'group', overlays: [overlay] }));
  });
});

describe('timeline view settings helpers', () => {
  const view: View = { id: 'v', databaseId: 'eras', name: 'T', type: 'timeline', config: { ...config, color: 'gone', label: ['title', 'gone'], overlays: [{ ...overlay, label: ['title', 'deleted'] }] }, position: 0, createdAt: '', updatedAt: '' };

  it('lists the columns a timeline points at and flags overlays with missing columns', () => {
    expect(referencedColumns(view)).toEqual(['start', 'end', 'team', 'gone', 'note', 'title', 'gone']);
    const overlayCols = new Map([['games', gameColumns]]);
    expect(brokenOverlays(view.config as TimelineConfig, overlayCols)).toEqual(['o1']);
    expect(brokenOverlays(view.config as TimelineConfig, new Map())).toEqual([]); // not loaded yet: nothing to judge
  });

  it('cleans deleted columns from the timeline and its loaded overlays', () => {
    const cleaned = cleanConfig(view, columns, new Map([['games', gameColumns]])) as TimelineConfig;
    expect(cleaned).toMatchObject({ color: null, label: ['title'] });
    expect(cleaned.overlays[0]!.label).toEqual(['title']);
  });
});

describe('TimelineView zoom (#82)', () => {
  it('shows the zoom level, and + / − save the next level', async () => {
    const onZoom = vi.fn();
    renderTimeline({ ...config, zoom: 2 }, vi.fn(), games, onZoom);
    await lanesLoaded();
    expect(screen.getByTestId('timeline-zoom')).toHaveTextContent('2×');
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(onZoom).toHaveBeenLastCalledWith(4);
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }));
    expect(onZoom).toHaveBeenLastCalledWith(1);
  });

  it('disables − at fit and + at the closest zoom', async () => {
    renderTimeline({ ...config }, vi.fn(), games, vi.fn());
    await lanesLoaded();
    expect(screen.getByTestId('timeline-zoom')).toHaveTextContent('Fit');
    expect(screen.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
    cleanup();
    renderTimeline({ ...config, zoom: 16 }, vi.fn(), games, vi.fn());
    await lanesLoaded();
    expect(screen.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  });

  it('has no zoom buttons without a way to save (dashboard tiles)', async () => {
    renderTimeline();
    await lanesLoaded();
    expect(screen.queryByRole('group', { name: 'Zoom' })).not.toBeInTheDocument();
  });
});
