import { describe, expect, it } from 'vitest';
import type { CellValue, Column, Row, TimelineConfig, TimelineOverlay } from '@lensiq/shared';
import {
  MIN_PX_PER_SHORT_YEAR,
  MIN_PX_PER_YEAR,
  chartWidth,
  stepZoom,
  zoomLabel,
  NOTION_HEX,
  TIMELINE_PALETTE,
  axisTicks,
  buildTimeline,
  cleanOverlay,
  cleanTimeline,
  contrastRatio,
  decimalYear,
  labelColor,
  niceStep,
  normalizeHex,
  pointOf,
  scalar,
} from './timeline';

// A small, made-up league: teams (lanes), eras (bars) and finals (markers).
const eraColumns: Column[] = [
  { id: 'title', name: 'Era', type: 'title' },
  { id: 'start', name: 'Start Year', type: 'number' },
  { id: 'end', name: 'End Year', type: 'number' },
  { id: 'team', name: 'Team', type: 'relation', relatedDataSourceId: 'teams' },
  { id: 'order', name: 'Line Order', type: 'rollup' },
  { id: 'city', name: 'City', type: 'rich_text' },
  { id: 'name', name: 'Team Name', type: 'rich_text' },
  { id: 'color', name: 'Primary Color', type: 'rollup' },
  { id: 'marker', name: 'Marker', type: 'formula' },
  { id: 'kind', name: 'Kind', type: 'select', options: [{ id: 'k1', name: 'Pro', color: 'blue' }, { id: 'k2', name: 'Amateur', color: 'red' }] },
];

const text = (value: string): CellValue => ({ kind: 'text', value });
const num = (value: number | null): CellValue => ({ kind: 'number', value });
const list = (...value: CellValue[]): CellValue => ({ kind: 'list', value });

function era(id: string, v: { start: number | null; end?: number | null; team: string[]; order?: number; city: string; name: string; color?: string; marker?: string }): Row {
  return {
    id,
    url: '',
    lastEditedTime: '',
    cells: {
      title: text(`${v.city} ${v.name}`),
      start: num(v.start),
      end: num(v.end ?? null),
      team: { kind: 'relation', value: v.team, hasMore: false },
      order: v.order === undefined ? list() : list(num(v.order)),
      city: text(v.city),
      name: text(v.name),
      color: v.color === undefined ? list() : list(text(v.color)),
      marker: text(v.marker ?? ''),
      kind: { kind: 'select', value: null },
    },
  };
}

const eras: Row[] = [
  era('e1', { start: 1920, end: 1959, team: ['t-hawks'], order: 2, city: 'Riverton', name: 'Hawks', color: '#1d3a8a' }),
  era('e2', { start: 1960, end: null, team: ['t-hawks'], order: 2, city: 'Lakeside', name: 'Hawks', color: '#1d3a8a', marker: 'Moved' }),
  era('e3', { start: 1933, end: 1969, team: ['t-bears'], order: 1, city: 'Port Ellis', name: 'Bears', color: '#fc0' }),
  // A wartime merger: one era on two teams' lanes.
  era('e4', { start: 1943, end: 1943, team: ['t-hawks', 't-bears'], order: 1, city: 'Combined', name: 'Hawk-Bears', color: 'not a color' }),
  era('e5', { start: null, team: ['t-owls'], city: 'Nowhere', name: 'Owls' }),
];

const teamTitles = new Map([
  ['t-hawks', 'Hawks'],
  ['t-bears', 'Bears'],
  ['t-owls', 'Owls'],
]);

const base: TimelineConfig = {
  filters: [],
  filterMode: 'and',
  sorts: [],
  start: 'start',
  end: 'end',
  numberScale: 'whole',
  laneBy: 'team',
  laneOrder: 'order',
  label: ['city', 'name'],
  color: 'color',
  marker: 'marker',
  overlays: [],
  markerOverlap: 'stack',
  range: { from: null, to: null },
};

const NOW = new Date(2026, 5, 15);
const build = (config: Partial<TimelineConfig> = {}, extra: Partial<Parameters<typeof buildTimeline>[0]> = {}) =>
  buildTimeline({ rows: eras, columns: eraColumns, config: { ...base, ...config }, laneTitles: teamTitles, now: NOW, ...extra });

describe('colors', () => {
  it('normalizes #RGB and #RRGGBB, and rejects anything else', () => {
    expect(normalizeHex(' #FC0 ')).toBe('#ffcc00');
    expect(normalizeHex('#1D3A8A')).toBe('#1d3a8a');
    for (const bad of ['fc0', '#ffcc0', '#ggg', 'red', '']) expect(normalizeHex(bad)).toBeNull();
  });

  it('picks black or white label text by contrast', () => {
    expect(labelColor('#ffcc00')).toBe('#000000');
    expect(labelColor('#1d3a8a')).toBe('#ffffff');
    expect(labelColor('#ffffff')).toBe('#000000');
    expect(labelColor('#000000')).toBe('#ffffff');
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    // The palette's fallback colors always get a label with at least 3:1 contrast.
    for (const c of TIMELINE_PALETTE) expect(contrastRatio(c, labelColor(c))).toBeGreaterThanOrEqual(3);
  });
});

describe('cell values', () => {
  it('reads rollup lists by their first non-empty value', () => {
    expect(scalar(list(text(''), num(null), num(4)))).toEqual(num(4));
    expect(scalar(list())).toBeUndefined();
    expect(scalar(text('x'))).toEqual(text('x'));
  });

  it('reads numbers, numeric text and dates as axis points', () => {
    expect(pointOf(num(1960))).toEqual({ kind: 'number', value: 1960 });
    expect(pointOf(text(' 1960 '))).toEqual({ kind: 'number', value: 1960 });
    expect(pointOf(text('1960s'))).toBeNull();
    expect(pointOf({ kind: 'date', value: { start: '2026-01-01', end: null } })).toMatchObject({ kind: 'date', value: 2026 });
    expect(pointOf({ kind: 'date', value: null })).toBeNull();
  });

  it('turns dates into decimal years', () => {
    expect(decimalYear('2026-01-01')).toBe(2026);
    expect(decimalYear('2026-07-02')).toBeCloseTo(2026.5, 2);
    expect(decimalYear('2024-12-31')).toBeCloseTo(2024 + 365 / 366, 6); // leap year
  });
});

describe('buildTimeline: lanes and bars', () => {
  it('groups bars into lanes by relation, ordered by the lane order rollup', () => {
    const m = build();
    expect(m.lanes.map((l) => l.title)).toEqual(['Bears', 'Hawks']);
    expect(m.lanes[1]!.bars.map((b) => b.label)).toEqual(['Riverton Hawks', 'Combined Hawk-Bears', 'Lakeside Hawks']);
  });

  it('treats whole-number ends as inclusive and a blank end as ongoing', () => {
    const hawks = build().lanes.find((l) => l.title === 'Hawks')!;
    const riverton = hawks.bars.find((b) => b.row.id === 'e1')!;
    expect([riverton.from, riverton.to, riverton.open, riverton.span]).toEqual([1920, 1960, false, '1920–1959']);
    const lakeside = hawks.bars.find((b) => b.row.id === 'e2')!;
    expect([lakeside.from, lakeside.to, lakeside.open, lakeside.span]).toEqual([1960, 2027, true, '1960–present']);
    const merger = hawks.bars.find((b) => b.row.id === 'e4')!;
    expect([merger.from, merger.to, merger.span]).toEqual([1943, 1944, '1943']);
  });

  it('puts an era on every lane it relates to, and stacks overlapping bars', () => {
    const m = build();
    const ids = (title: string) => m.lanes.find((l) => l.title === title)!.bars.map((b) => [b.row.id, b.sub]);
    expect(ids('Bears')).toEqual([['e3', 0], ['e4', 1]]);
    expect(ids('Hawks')).toEqual([['e1', 0], ['e4', 1], ['e2', 0]]);
    expect(m.lanes.map((l) => l.rows)).toEqual([2, 2]);
  });

  it('lists rows without a start instead of drawing them, and hides their empty lane', () => {
    const m = build();
    expect(m.noStart).toBe(1);
    expect(m.lanes.some((l) => l.title === 'Owls')).toBe(false);
  });

  it('colors bars by hex text (rollup), falls back to the palette for invalid values, and picks label color', () => {
    const m = build();
    const bar = (id: string) => m.lanes.flatMap((l) => l.bars).find((b) => b.row.id === id)!;
    expect(bar('e1')).toMatchObject({ color: '#1d3a8a', textColor: '#ffffff' });
    expect(bar('e3')).toMatchObject({ color: '#ffcc00', textColor: '#000000' });
    expect(bar('e4').color).toBe(TIMELINE_PALETTE[0]); // invalid hex: the lane's palette color (Bears is lane 0)
  });

  it('colors bars by a select column with Notion option colors', () => {
    const rows = eras.map((r, i) => ({ ...r, cells: { ...r.cells, kind: { kind: 'select', value: i % 2 ? eraColumns[9]!.options![1]! : eraColumns[9]!.options![0]! } as CellValue } }));
    const m = build({ color: 'kind' }, { rows });
    expect(m.lanes.flatMap((l) => l.bars).find((b) => b.row.id === 'e1')!.color).toBe(NOTION_HEX.blue);
    expect(m.lanes.flatMap((l) => l.bars).find((b) => b.row.id === 'e2')!.color).toBe(NOTION_HEX.red);
  });

  it('draws a marker at a bar start when the marker column has text', () => {
    const bars = build().lanes.flatMap((l) => l.bars);
    expect(bars.find((b) => b.row.id === 'e2')!.marker).toBe('Moved');
    expect(bars.find((b) => b.row.id === 'e1')!.marker).toBeNull();
  });

  it('gives one lane per row, in the view order, when there is no lane column', () => {
    const m = build({ laneBy: null, laneOrder: null });
    expect(m.lanes.map((l) => l.title)).toEqual(['Riverton Hawks', 'Lakeside Hawks', 'Port Ellis Bears', 'Combined Hawk-Bears']);
    expect(m.lanes.every((l) => l.bars.length === 1)).toBe(true);
  });

  it('orders lanes by title without a lane order, and puts rows with no lane last', () => {
    const rows = [...eras, era('e6', { start: 1990, end: 1995, team: [], city: 'Free', name: 'Agents' })];
    const m = build({ laneOrder: null }, { rows });
    expect(m.lanes.map((l) => l.title)).toEqual(['Bears', 'Hawks', 'No Team']);
  });

  it('labels bars with the row title when no label columns are set', () => {
    expect(build({ label: [] }).lanes[0]!.bars[0]!.label).toBe('Port Ellis Bears');
  });

  it('returns nothing to draw without a start column', () => {
    const m = build({ start: null });
    expect(m).toMatchObject({ lanes: [], domain: null, noStart: eras.length });
  });
});

describe('buildTimeline: axis range and number scale', () => {
  it('fits the axis to the data, with open bars running to this year', () => {
    expect(build().domain).toEqual({ from: 1920, to: 2027 });
  });

  it('clips to a set range (inclusive end for whole years) and hides lanes with nothing in it', () => {
    const m = build({ range: { from: 1965, to: 1980 } });
    expect(m.domain).toEqual({ from: 1965, to: 1981 });
    expect(m.lanes.map((l) => [l.title, l.bars.map((b) => b.row.id)])).toEqual([
      ['Bears', ['e3']],
      ['Hawks', ['e2']],
    ]);
    expect(build({ range: { from: 1990, to: null } }).lanes.map((l) => l.title)).toEqual(['Hawks']);
  });

  it('reads plain decimals with an exclusive end when the scale is decimal', () => {
    const rows = [era('d1', { start: 1.5, end: 2.25, team: ['t-hawks'], city: 'A', name: 'B' }), era('d2', { start: 3, end: null, team: ['t-bears'], city: 'C', name: 'D' })];
    const m = build({ numberScale: 'decimal', laneOrder: null }, { rows });
    const bars = m.lanes.flatMap((l) => l.bars);
    expect(bars.find((b) => b.row.id === 'd1')).toMatchObject({ from: 1.5, to: 2.25, span: '1.5–2.25' });
    // An open bar on a decimal axis runs to the end of the data.
    expect(bars.find((b) => b.row.id === 'd2')).toMatchObject({ from: 3, open: true });
    expect(m.domain).toEqual({ from: 1.5, to: 3 });
    expect(m.yearAxis).toBe(false);
  });

  it('rounds decimals to whole years on a whole scale', () => {
    const rows = [era('r1', { start: 1960.4, end: 1969.6, team: ['t-hawks'], city: 'A', name: 'B' })];
    expect(build({}, { rows }).lanes[0]!.bars[0]).toMatchObject({ from: 1960, to: 1971, span: '1960–1970' });
  });

  it('places date bars by decimal year, with ranges, open ends and single days', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Phase', type: 'title' },
      { id: 'when', name: 'When', type: 'date' },
      { id: 'done', name: 'Done', type: 'date' },
    ];
    const dateRow = (id: string, when: { start: string; end: string | null }, done: string | null): Row => ({
      id,
      url: '',
      lastEditedTime: '',
      cells: { title: text(id), when: { kind: 'date', value: when }, done: { kind: 'date', value: done ? { start: done, end: null } : null } },
    });
    const rows = [dateRow('range', { start: '2026-01-01', end: '2026-07-02' }, null), dateRow('single', { start: '2026-03-01', end: null }, null)];
    const config = { ...base, start: 'when', end: null, laneBy: null, laneOrder: null, label: [], color: null, marker: null };
    const m = buildTimeline({ rows, columns, config, now: NOW });
    const [range, single] = m.lanes.map((l) => l.bars[0]!);
    expect(range!.from).toBe(2026);
    expect(range!.to).toBeCloseTo(decimalYear('2026-07-03'), 9);
    expect(single!.to).toBeCloseTo(decimalYear('2026-03-02'), 9);
    expect(m.yearAxis).toBe(true);
    // A short date range snaps to whole months: Jan 1 to Aug 1, 2026.
    expect(m.domain!.from).toBe(2026);
    expect(m.domain!.to).toBeCloseTo(decimalYear('2026-08-01'), 6);

    // A range on a date axis is in years, its end year included.
    expect(buildTimeline({ rows, columns, config: { ...config, range: { from: 2026, to: 2026 } }, now: NOW }).domain).toEqual({ from: 2026, to: 2027 });

    // With an end column, a blank end runs to today.
    const open = buildTimeline({ rows, columns, config: { ...config, end: 'done' }, now: NOW });
    expect(open.lanes[0]!.bars[0]).toMatchObject({ open: true });
    expect(open.lanes[0]!.bars[0]!.to).toBeCloseTo(decimalYear('2026-06-16'), 9);

    // An inclusive end runs to the start of the next calendar day: a Dec 31 end stops at the new year.
    const nye = buildTimeline({ rows: [dateRow('nye', { start: '2024-12-31', end: null }, null)], columns, config, now: NOW });
    expect(nye.lanes[0]!.bars[0]!.to).toBe(2025);
  });

  it('stacks coincident point bars instead of drawing one over the other', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Item', type: 'title' },
      { id: 'at', name: 'At', type: 'number' },
      { id: 'group', name: 'Group', type: 'rich_text' },
    ];
    const point = (id: string, at: number): Row => ({ id, url: '', lastEditedTime: '', cells: { title: text(id), at: num(at), group: text('All') } });
    const config = { ...base, start: 'at', end: 'at', numberScale: 'decimal' as const, laneBy: 'group', laneOrder: null, label: [], color: null, marker: null };
    const m = buildTimeline({ rows: [point('a', 5), point('b', 5), point('c', 6)], columns, config, now: NOW });
    expect(m.lanes[0]!.bars.map((b) => [b.row.id, b.sub])).toEqual([['a', 0], ['b', 1], ['c', 0]]);
    expect(m.lanes[0]!.rows).toBe(2);
  });

  it('fits a short date axis to the month a bar ends in, also on its last day', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Task', type: 'title' },
      { id: 'when', name: 'When', type: 'date' },
    ];
    const config = { ...base, start: 'when', end: null, laneBy: null, laneOrder: null, label: [], color: null, marker: null };
    const rows: Row[] = [{ id: 'jan31', url: '', lastEditedTime: '', cells: { title: text('jan31'), when: { kind: 'date', value: { start: '2026-01-31', end: null } } } }];
    const m = buildTimeline({ rows, columns, config, now: NOW });
    expect(m.domain!.from).toBe(2026);
    expect(m.domain!.to).toBeCloseTo(decimalYear('2026-02-01'), 9);
    const dec31 = { ...rows[0]!, cells: { ...rows[0]!.cells, when: { kind: 'date', value: { start: '2025-12-31', end: null } } as CellValue } };
    expect(buildTimeline({ rows: [dec31], columns, config, now: NOW }).domain).toEqual({ from: decimalYear('2025-12-01'), to: 2026 });
  });

  it('stacks overlapping bars at any scale, even with values far below 1e-9', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Item', type: 'title' },
      { id: 'a', name: 'A', type: 'number' },
      { id: 'b', name: 'B', type: 'number' },
      { id: 'group', name: 'Group', type: 'rich_text' },
    ];
    const bar = (id: string, a: number, b: number): Row => ({ id, url: '', lastEditedTime: '', cells: { title: text(id), a: num(a), b: num(b), group: text('All') } });
    const config = { ...base, start: 'a', end: 'b', numberScale: 'decimal' as const, laneBy: 'group', laneOrder: null, label: [], color: null, marker: null };
    const m = buildTimeline({ rows: [bar('wide', 0, 4e-10), bar('inner', 1e-10, 3e-10), bar('after', 4e-10, 5e-10)], columns, config, now: NOW });
    expect(m.lanes[0]!.bars.map((x) => [x.row.id, x.sub])).toEqual([['wide', 0], ['inner', 1], ['after', 0]]);
  });

  it('keeps back-to-back single days on one sub-row in a leap year', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Task', type: 'title' },
      { id: 'when', name: 'When', type: 'date' },
      { id: 'group', name: 'Group', type: 'rich_text' },
    ];
    const day = (id: string, start: string): Row => ({ id, url: '', lastEditedTime: '', cells: { title: text(id), when: { kind: 'date', value: { start, end: null } }, group: text('All') } });
    const config = { ...base, start: 'when', end: null, laneBy: 'group', laneOrder: null, label: [], color: null, marker: null };
    for (const y of ['2024', '2026']) {
      const m = buildTimeline({ rows: [day('a', `${y}-01-01`), day('b', `${y}-01-02`)], columns, config, now: NOW });
      expect(m.lanes).toHaveLength(1);
      expect(m.lanes[0]!.rows).toBe(1);
    }
  });
});

describe('buildTimeline: overlays', () => {
  const gameColumns: Column[] = [
    { id: 'title', name: 'Game', type: 'title' },
    { id: 'season', name: 'Season', type: 'number' },
    { id: 'winner', name: 'Winner', type: 'relation', relatedDataSourceId: 'teams' },
    { id: 'loser', name: 'Loser', type: 'relation', relatedDataSourceId: 'teams' },
    { id: 'score', name: 'Score', type: 'rich_text' },
    { id: 'type', name: 'Type', type: 'select', options: [{ id: 'g1', name: 'Final', color: 'yellow' }, { id: 'g2', name: 'Semi', color: 'gray' }] },
  ];
  const game = (id: string, season: number | null, winner: string[], loser: string[], type: 'g1' | 'g2' = 'g1'): Row => ({
    id,
    url: '',
    lastEditedTime: '',
    cells: {
      title: text(`Final ${season}`),
      season: num(season),
      winner: { kind: 'relation', value: winner, hasMore: false },
      loser: { kind: 'relation', value: loser, hasMore: false },
      score: text('21–14'),
      type: { kind: 'select', value: gameColumns[5]!.options!.find((o) => o.id === type)! },
    },
  });
  const games = [
    game('g-1950', 1950, ['t-hawks'], ['t-bears']),
    game('g-1966', 1966, ['t-bears'], ['t-hawks']),
    game('g-semi', 1967, ['t-hawks'], ['t-bears'], 'g2'),
    game('g-owls', 1999, ['t-owls'], ['t-hawks']), // Owls have no visible lane
    game('g-none', null, ['t-hawks'], []),
  ];
  const overlay: TimelineOverlay = {
    id: 'o1',
    databaseId: 'games',
    at: 'season',
    lanes: [
      { columnId: 'winner', style: 'filled' },
      { columnId: 'loser', style: 'hollow' },
    ],
    label: ['title', 'score'],
    colorBy: 'type',
    filters: [],
    filterMode: 'and',
  };
  const withGames = (o: Partial<TimelineOverlay> = {}, config: Partial<TimelineConfig> = {}) =>
    build(config, { overlays: [{ overlay: { ...overlay, ...o }, columns: gameColumns, rows: games }] });

  it('places a filled marker on the winner lane and a hollow one on the loser lane, mid-year', () => {
    const m = withGames();
    const markers = (title: string) => m.lanes.find((l) => l.title === title)!.markers.map((x) => [x.row.id, x.style, x.at, x.role]);
    expect(markers('Hawks')).toEqual([
      ['g-1950', 'filled', 1950.5, 'Winner'],
      ['g-1966', 'hollow', 1966.5, 'Loser'],
      ['g-semi', 'filled', 1967.5, 'Winner'],
      ['g-owls', 'hollow', 1999.5, 'Loser'],
    ]);
    expect(markers('Bears').map((x) => x[0])).toEqual(['g-1950', 'g-1966', 'g-semi']);
  });

  it('labels and colors markers from the overlay settings', () => {
    const marker = withGames().lanes.find((l) => l.title === 'Bears')!.markers[0]!;
    expect(marker).toMatchObject({ label: 'Final 1950 · 21–14', atText: '1950', color: NOTION_HEX.yellow });
  });

  it('counts overlay rows that link to no visible lane or have no position', () => {
    // g-owls: winner lane hidden (counted once, its loser marker still shows); g-none: no season.
    expect(withGames().unplaced).toBe(2);
  });

  it('filters overlay rows like a view', () => {
    const m = withGames({ filters: [{ id: 'f', columnId: 'type', op: 'any_of', value: ['g1'] }] });
    expect(m.lanes.find((l) => l.title === 'Hawks')!.markers.map((x) => x.row.id)).toEqual(['g-1950', 'g-1966', 'g-owls']);
  });

  it('draws a marker on the sub-row of the bar it falls on', () => {
    const m = withGames({}, {});
    const bears = m.lanes.find((l) => l.title === 'Bears')!;
    expect(bears.markers.find((x) => x.row.id === 'g-1966')!.sub).toBe(0);
  });

  it('drops markers outside the axis range', () => {
    const m = withGames({}, { range: { from: 1960, to: 1970 } });
    expect(m.lanes.flatMap((l) => l.markers).map((x) => x.row.id)).not.toContain('g-1950');
  });

  it('places relation markers by page ID only, never on an "Untitled" lane by title', () => {
    // Lane titles not loaded (related database not shared): every lane is "Untitled".
    const m = build({}, { laneTitles: new Map(), overlays: [{ overlay: { ...overlay, lanes: [{ columnId: 'winner', style: 'filled' }] }, columns: gameColumns, rows: [game('g-x', 1950, ['t-elsewhere'], [])] }] });
    expect(m.lanes.flatMap((l) => l.markers)).toEqual([]);
    expect(m.unplaced).toBe(1);
  });

  it('leaves markers that link to no lane out of the axis range', () => {
    const plain = build();
    const far = build({}, { overlays: [{ overlay, columns: gameColumns, rows: [game('g-2100', 2100, ['t-elsewhere'], ['t-nobody'])] }] });
    expect(far.domain).toEqual(plain.domain);
    expect(far.lanes.flatMap((l) => l.markers)).toEqual([]);
  });

  it('numbers markers at the same spot on a lane, in order, so they can be stacked or grouped', () => {
    const extra = [...games, game('g-1966b', 1966, ['t-bears'], ['t-owls'], 'g2')];
    const m = build({}, { overlays: [{ overlay, columns: gameColumns, rows: extra }] });
    const bears = m.lanes.find((l) => l.title === 'Bears')!.markers.map((x) => [x.row.id, x.at, x.stackIndex, x.stackSize]);
    expect(bears).toEqual([
      ['g-1950', 1950.5, 0, 1],
      ['g-1966', 1966.5, 0, 2],
      ['g-1966b', 1966.5, 1, 2],
      ['g-semi', 1967.5, 0, 1],
    ]);
  });

  it('skips an overlay with no position column', () => {
    const m = withGames({ at: null });
    expect(m.lanes.flatMap((l) => l.markers)).toEqual([]);
    expect(m.unplaced).toBe(games.length);
  });
});

describe('axisTicks', () => {
  it('picks nice steps', () => {
    expect(niceStep(107, 10)).toBe(20);
    expect(niceStep(9, 10)).toBe(1);
    expect(niceStep(0.9, 10)).toBeCloseTo(0.1, 10);
    // A step that is exactly a negative power of ten stays that step on every engine (#84).
    expect(niceStep(0.0004, 4)).toBe(0.0001);
    expect(niceStep(0.003, 3)).toBe(0.001);
    expect(niceStep(0.00005, 5)).toBe(0.00001);
  });

  it('ticks whole years, never at fractions', () => {
    expect(axisTicks({ from: 1920, to: 2027 }, true, 12).map((t) => t.label)).toEqual(['1920', '1930', '1940', '1950', '1960', '1970', '1980', '1990', '2000', '2010', '2020']);
    expect(axisTicks({ from: 2020, to: 2024 }, true, 50).map((t) => t.at)).toEqual([2020, 2021, 2022, 2023, 2024]);
  });

  it('ticks months on a short date range', () => {
    const ticks = axisTicks({ from: 2026, to: 2026.5 }, true, 12);
    expect(ticks[0]).toEqual({ at: 2026, label: 'Jan 2026' });
    expect(ticks.map((t) => t.label)).toContain('Apr');
  });

  it('ticks decimals on a plain number axis', () => {
    expect(axisTicks({ from: 0, to: 1 }, false, 5).map((t) => t.label)).toEqual(['0', '0.2', '0.4', '0.6', '0.8', '1']);
  });

  it('always ends and stays within the tick budget, even for extreme ranges', () => {
    // 1e16 + 0.2 rounds back to 1e16: a loop that only adds the step never ends.
    const huge = axisTicks({ from: 1e16, to: 1e16 + 2 }, false, 10);
    expect(huge.length).toBeGreaterThan(0);
    expect(huge.length).toBeLessThanOrEqual(21);
    for (let i = 1; i < huge.length; i++) expect(huge[i]!.at).toBeGreaterThan(huge[i - 1]!.at);
    // A tiny range must not get millions of ticks from a fixed tolerance.
    expect(axisTicks({ from: 0, to: 1e-15 }, false, 5).length).toBeLessThanOrEqual(11);
  });

  it('labels small decimal ticks with as many places as the step needs', () => {
    expect(axisTicks({ from: 0, to: 0.0004 }, false, 4).map((t) => t.label)).toEqual(['0', '0.0001', '0.0002', '0.0003', '0.0004']);
    expect(axisTicks({ from: 1000000, to: 1000000.0004 }, false, 4).map((t) => t.label)).toContain('1000000.0002');
  });
});

describe('decimal precision', () => {
  it('keeps small decimals exact in bar spans and marker positions', () => {
    const columns: Column[] = [
      { id: 'title', name: 'Item', type: 'title' },
      { id: 'a', name: 'A', type: 'number' },
      { id: 'b', name: 'B', type: 'number' },
    ];
    const rows: Row[] = [{ id: 'r', url: '', lastEditedTime: '', cells: { title: text('r'), a: num(0.00012), b: num(0.00034) } }];
    const config = { ...base, start: 'a', end: 'b', numberScale: 'decimal' as const, laneBy: null, laneOrder: null, label: [], color: null, marker: null };
    expect(buildTimeline({ rows, columns, config, now: NOW }).lanes[0]!.bars[0]!.span).toBe('0.00012–0.00034');
  });
});

describe('cleaning settings', () => {
  it('drops references to deleted columns from the timeline and its overlays', () => {
    const ok = new Set(['start', 'team', 'city']);
    expect(cleanTimeline(base, ok)).toMatchObject({ start: 'start', end: null, laneBy: 'team', laneOrder: null, color: null, marker: null, label: ['city'] });
    const o: TimelineOverlay = {
      id: 'o',
      databaseId: 'g',
      at: 'season',
      lanes: [{ columnId: 'winner', style: 'filled' }, { columnId: 'gone', style: 'hollow' }],
      label: ['gone'],
      colorBy: 'gone',
      filters: [{ id: 'f', columnId: 'gone', op: 'is_empty' }],
      filterMode: 'and',
    };
    expect(cleanOverlay(o, new Set(['season', 'winner']))).toMatchObject({ at: 'season', colorBy: null, lanes: [{ columnId: 'winner' }], label: [], filters: [] });
  });
});

describe('zoom (#82)', () => {
  it('steps between Fit, 2×, 4×, 8× and 16×, stopping at the ends', () => {
    expect(stepZoom(undefined, 1)).toBe(2);
    expect(stepZoom(4, 1)).toBe(8);
    expect(stepZoom(16, 1)).toBe(16);
    expect(stepZoom(2, -1)).toBe(1);
    expect(stepZoom(1, -1)).toBe(1);
    expect(zoomLabel(1)).toBe('Fit');
    expect(zoomLabel(8)).toBe('8×');
  });

  it('fits the room available, keeps a minimum width per year, and multiplies by the zoom', () => {
    expect(chartWidth({ available: 1000, span: 100, yearAxis: true })).toBe(1000); // 100 years fit at 10px
    expect(chartWidth({ available: 500, span: 100, yearAxis: true })).toBe(100 * MIN_PX_PER_YEAR); // wider than the room: scrolls
    expect(chartWidth({ available: 500, span: 2, yearAxis: true })).toBe(2 * MIN_PX_PER_SHORT_YEAR); // room for months
    expect(chartWidth({ available: 1000, span: 100, yearAxis: true, zoom: 4 })).toBe(4000);
    expect(chartWidth({ available: 800, span: 5, yearAxis: false, zoom: 2 })).toBe(1600); // decimal axis
    expect(chartWidth({ available: 800, span: 5, yearAxis: false, zoom: 3 as never })).toBe(800); // unknown level: fit
  });
});
