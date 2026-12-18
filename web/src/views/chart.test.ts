import { describe, expect, it } from 'vitest';
import type { ChartBreakoutPart, ChartConfig, Row } from '@lensiq/shared';
import { AXIS_CHAR_PX, MAX_AXIS_LABEL_PX, OTHER_KEY, REST_PART, TOTAL_COLOR, TOTAL_KEY, assignColors, barLimit, categoryAxis, fitLabel, breakoutPartOf, bucketOf, chartData, effectiveLabels, formatPercent, labelBase, labelModes, seriesColor, valueLabel } from './chart';
import { columns, rows } from './fixtures';

const base: ChartConfig = {
  filters: [],
  filterMode: 'and',
  sorts: [],
  chartType: 'bar',
  x: 'stat',
  dateGrouping: 'month',
  aggregation: 'count',
  y: null,
  splitBy: null,
  horizontal: false,
  stacked: false,
  cumulative: false,
  sortBy: 'x',
  hideEmpty: false,
};
const chart = (c: Partial<ChartConfig>) => chartData(rows, columns, { ...base, ...c });
const series = (c: Partial<ChartConfig>) => {
  const r = chart(c);
  if (r.kind !== 'series') throw new Error(`expected series, got ${r.kind}`);
  return r;
};

describe('chartData', () => {
  it('counts rows per status in option order, colored by option', () => {
    const r = series({});
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Applied', 2],
      ['Interviewing', 1],
      ['Offer', 1],
    ]);
    expect(r.categoryColors.get('s1')).toBe(seriesColor(1)); // blue option -> blue slot
    expect(r.categoryColors.get('s3')).toBe(seriesColor(6)); // green option -> green slot
  });

  it('sums, averages, min and max a number column, ignoring empty values', () => {
    expect(series({ aggregation: 'sum', y: 'sal' }).data.map((p) => p.value)).toEqual([120000, 145000, 160000]);
    expect(series({ aggregation: 'avg', y: 'sal' }).data[0]!.value).toBe(120000); // Contoso has no salary
    expect(series({ x: 'rem', aggregation: 'max', y: 'sal' }).data.map((p) => [p.label, p.value])).toEqual([
      ['Remote', 145000],
      ['Not remote', 160000],
    ]);
  });

  it('needs a number column for non-count aggregations', () => {
    expect(chart({ aggregation: 'sum', y: null })).toMatchObject({ kind: 'empty' });
  });

  it('buckets dates by month and fills gaps; undated rows are left out', () => {
    const r = series({ x: 'appl', chartType: 'line' });
    expect(r.xIsTime).toBe(true);
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Oct 2026', 2],
      ['Nov 2026', 1],
    ]);
    const weekly = series({ x: 'appl', dateGrouping: 'week' });
    expect(weekly.data[0]!.label).toBe('Week of Sep 28'); // Oct 1, 2026 is a Thursday
    expect(weekly.data.length).toBe(7); // Sep 28 .. Nov 9 (Nov 15 is a Sunday), every week present
  });

  it('runs a cumulative total on line charts', () => {
    expect(series({ x: 'appl', chartType: 'line', cumulative: true }).data.map((p) => p.value)).toEqual([2, 3]);
  });

  it('counts a row once per tag for multi-select and shows an empty bucket only when used', () => {
    const r = series({ x: 'tags' });
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Frontend', 2],
      ['Full stack', 2],
      ['No Tags', 1],
    ]);
  });

  it('splits into series by a select, colored by option', () => {
    const r = series({ x: 'appl', splitBy: 'stat' });
    expect(r.series.map((s) => s.label)).toEqual(['Applied', 'Interviewing']); // Offer has no dated rows
    expect(r.data[0]).toMatchObject({ label: 'Oct 2026', s1: 1, s2: 1 });
    expect(r.series[0]!.color).toBe(seriesColor(1));
  });

  it('sorts categories by value and hides empty ones', () => {
    const r = series({ x: 'city', sortBy: 'value' });
    expect(r.data[0]!.label).toBe('Austin'); // tie order is stable; each city is one row
    expect(series({ x: 'stat', hideEmpty: true, aggregation: 'sum', y: 'sal' }).data).toHaveLength(3);
  });

  it('computes stat tiles', () => {
    expect(chart({ chartType: 'stat' })).toMatchObject({ kind: 'stat', value: 4, label: 'Count' });
    expect(chart({ chartType: 'stat', aggregation: 'sum', y: 'sal' })).toMatchObject({ value: 425000, label: 'Sum of Salary' });
    expect(chartData([], columns, { ...base, chartType: 'stat', aggregation: 'avg', y: 'sal' })).toMatchObject({ value: null });
  });

  it('pie drops empty slices and ignores split', () => {
    const r = series({ chartType: 'pie', splitBy: 'rem' });
    expect(r.series).toHaveLength(1);
    expect(r.data.every((p) => Number(p.value) > 0)).toBe(true);
  });

  it('asks for an x-axis when none is set', () => {
    expect(chart({ x: null })).toMatchObject({ kind: 'empty', reason: expect.stringContaining('x-axis') });
  });
});

describe('assignColors', () => {
  it('maps Notion colors to their hue, then fills free slots in order, never cycling', () => {
    const c = assignColors([
      { key: 'a', notionColor: 'green' },
      { key: 'b', notionColor: 'default' },
      { key: 'c' },
    ]);
    expect(c.get('a')).toBe(seriesColor(6));
    expect(c.get('b')).toBe(seriesColor(1));
    expect(c.get('c')).toBe(seriesColor(2));
    const many = assignColors(Array.from({ length: 10 }, (_, i) => ({ key: String(i) })));
    expect(many.get('8')).toBe('var(--series-other)');
  });
});

describe('bucketOf', () => {
  it('starts weeks on Monday', () => {
    expect(bucketOf('2026-11-22', 'week')).toBe('2026-11-16'); // Sunday -> previous Monday
    expect(bucketOf('2026-11-16', 'week')).toBe('2026-11-16');
    expect(bucketOf('2026-11-16', 'year')).toBe('2026');
  });
});

describe('value labels (#56)', () => {
  const fmt = (n: number) => String(n);

  it('offers percent only for count and sum on bar and donut charts', () => {
    expect(labelModes({ ...base })).toEqual(['off', 'value', 'percent', 'both']);
    expect(labelModes({ ...base, chartType: 'pie', aggregation: 'sum', y: 'sal' })).toEqual(['off', 'value', 'percent', 'both']);
    expect(labelModes({ ...base, aggregation: 'avg', y: 'sal' })).toEqual(['off', 'value']);
    expect(labelModes({ ...base, chartType: 'line' })).toEqual(['off', 'value']);
    expect(labelModes({ ...base, chartType: 'stat' })).toEqual(['off']);
  });

  it('falls back to plain values when a saved mode no longer applies, and is off by default', () => {
    expect(effectiveLabels(base)).toBe('off');
    expect(effectiveLabels({ ...base, showValues: 'both' })).toBe('both');
    expect(effectiveLabels({ ...base, chartType: 'line', showValues: 'percent' })).toBe('value');
  });

  it('percent is out of the whole chart, so the labels add up to 100%', () => {
    expect(labelBase(series({}))).toBe(4);
    expect(labelBase(series({ splitBy: 'rem', stacked: true }))).toBe(4); // every segment of every bar
    expect(labelBase(series({ x: 'tags' }))).toBe(5); // a row with two tags is in two bars
  });

  it('writes the value, the percent, or both', () => {
    expect(valueLabel(2, 'value', 4, fmt)).toBe('2');
    expect(valueLabel(2, 'percent', 4, fmt)).toBe('50%');
    expect(valueLabel(1, 'both', 3, fmt)).toBe('1 (33%)');
    expect(valueLabel(2, 'off', 4, fmt)).toBe('');
    expect(valueLabel(1250.5, 'value', 0, (n) => `$${n.toFixed(2)}`)).toBe('$1250.50');
  });

  it('rounds percents, shows slivers as <1% and never divides by zero', () => {
    expect(formatPercent(1, 3)).toBe('33%');
    expect(formatPercent(2, 3)).toBe('67%');
    expect(formatPercent(1, 400)).toBe('<1%');
    expect(formatPercent(0, 10)).toBe('0%');
    expect(formatPercent(5, 0)).toBe('0%');
  });
});

describe('chart totals (#52)', () => {
  const total = (r: ReturnType<typeof series>) => r.data.find((p) => p.key === TOTAL_KEY);

  it('adds a Total bar last, in a neutral color, even when sorted by value', () => {
    const r = series({ showTotal: true, sortBy: 'value' });
    expect(r.data.at(-1)).toMatchObject({ key: TOTAL_KEY, label: 'Total', value: 4 });
    expect(r.categoryColors.get(TOTAL_KEY)).toBe(TOTAL_COLOR);
    expect(r.total).toBe(4);
    expect(total(series({}))).toBeUndefined(); // off by default
  });

  it('counts rows, not bars: a row with two tags counts once', () => {
    const r = series({ x: 'tags', showTotal: true });
    expect(total(r)!.value).toBe(4);
    expect(r.total).toBe(4);
  });

  it('splits the Total bar like the other bars', () => {
    expect(total(series({ splitBy: 'rem', stacked: true, showTotal: true }))).toMatchObject({ true: 2, false: 2 });
  });

  it('sums a number column, and has no total for average, min or max', () => {
    expect(series({ aggregation: 'sum', y: 'sal', showTotal: true }).total).toBe(425000);
    const avg = series({ aggregation: 'avg', y: 'sal', showTotal: true });
    expect(avg.total).toBeNull();
    expect(total(avg)).toBeUndefined();
  });

  it('leaves out rows that are not on the chart, like undated rows on a date axis', () => {
    expect(total(series({ x: 'appl', showTotal: true }))!.value).toBe(3);
  });

  it('donut and line charts get the total without an extra slice or point', () => {
    const pie = series({ chartType: 'pie', showTotal: true });
    expect(pie.total).toBe(4);
    expect(total(pie)).toBeUndefined();
    expect(total(series({ chartType: 'line', x: 'appl', showTotal: true }))).toBeUndefined();
  });

  it('percent labels ignore the Total bar, which shows just its value', () => {
    expect(labelBase(series({ showTotal: true }))).toBe(4);
    expect(valueLabel(4, 'both', 4, String, true)).toBe('4');
  });
});

describe('break-outs (#81)', () => {
  const TODAY = '2026-11-18';
  /**
   * A break-out part for tests.
   * @param id Part ID, also its name.
   * @param filters Its conditions.
   * @returns The part.
   */
  const part = (id: string, filters: ChartBreakoutPart['filters'] = []): ChartBreakoutPart => ({ id, name: id, filters, filterMode: 'and' });
  const thisWeek = part('This week', [{ id: 'f', columnId: 'appl', op: 'past_days', value: 7 }]);
  /**
   * Chart data with break-outs, as of TODAY.
   * @param c Settings to change.
   * @returns The series result.
   */
  const broken = (c: Partial<ChartConfig>) => {
    const r = chartData(rows, columns, { ...base, ...c }, TODAY);
    if (r.kind !== 'series') throw new Error('expected series');
    return r;
  };

  it('splits a category into its parts, in place, next to the other categories', () => {
    const r = broken({ showTotal: true, breakouts: [{ id: 'b', categories: ['s1'], parts: [thisWeek, part('Older')] }] });
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Applied · This week', 1], // Fabrikam, applied 3 days ago
      ['Applied · Older', 1], // Contoso
      ['Interviewing', 1],
      ['Offer', 1],
      ['Total', 4], // rows still counted once
    ]);
    expect(r.total).toBe(4);
  });

  it('puts rows that match no part under "· other", shown only when it has rows', () => {
    const r = broken({ breakouts: [{ id: 'b', categories: ['s1'], parts: [thisWeek] }] });
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Applied · This week', 1],
      ['Applied · other', 1],
      ['Interviewing', 1],
      ['Offer', 1],
    ]);
    const none = broken({ breakouts: [{ id: 'b', categories: ['s2'], parts: [part('Remote', [{ id: 'r', columnId: 'rem', op: 'checked' }])] }] });
    expect(none.data.map((p) => p.label)).toEqual(['Applied', 'Interviewing · Remote', 'Offer']);
  });

  it('keeps "· other" when it has rows whose values add up to 0 (Codex review on #83)', () => {
    const zeroSalaries = rows.map((r) => (r.id === 'b' ? { ...r, cells: { ...r.cells, sal: { kind: 'number' as const, value: 0 } } } : r));
    const r = chartData(zeroSalaries, columns, { ...base, aggregation: 'sum', y: 'sal', breakouts: [{ id: 'b', categories: ['s1'], parts: [thisWeek] }] }, TODAY);
    if (r.kind !== 'series') throw new Error('expected series');
    expect(r.data.map((p) => [p.label, p.value])).toContainEqual(['Applied · other', 0]); // Contoso, salary 0
  });

  it('keeps a part with no rows (unless Hide empty is on), and the first matching part wins', () => {
    const parts = [part('Any'), thisWeek];
    expect(broken({ breakouts: [{ id: 'b', categories: ['s1'], parts }] }).data.map((p) => [p.label, p.value]).slice(0, 2)).toEqual([
      ['Applied · Any', 2],
      ['Applied · This week', 0],
    ]);
    expect(broken({ hideEmpty: true, breakouts: [{ id: 'b', categories: ['s1'], parts }] }).data.map((p) => p.label)).not.toContain('Applied · This week');
  });

  it('applies one break-out to several categories, which keep their own colors', () => {
    const r = broken({ breakouts: [{ id: 'b', categories: ['s1', 's3'], parts: [part('Remote', [{ id: 'r', columnId: 'rem', op: 'checked' }]), part('On site')] }] });
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Applied · Remote', 1],
      ['Applied · On site', 1],
      ['Interviewing', 1],
      ['Offer · Remote', 0],
      ['Offer · On site', 1],
    ]);
    expect(r.categoryColors.get(r.data[0]!.key)).toBe(seriesColor(1)); // Applied's blue
    expect(r.categoryColors.get(r.data[1]!.key)).toBe(seriesColor(1));
    expect(r.categoryColors.get(r.data[4]!.key)).toBe(seriesColor(6)); // Offer's green
  });

  it('breaks out a free-text category', () => {
    const r = broken({ x: 'city', breakouts: [{ id: 'b', categories: ['Austin'], parts: [part('Remote', [{ id: 'r', columnId: 'rem', op: 'checked' }])] }] });
    expect(r.data.map((p) => [p.label, p.value])).toEqual([
      ['Austin · Remote', 0],
      ['Austin · other', 1],
      ['Chicago', 1],
      ['chicago', 1],
      ['No City', 1],
    ]);
  });

  it('works with Split by, and is ignored on date axes, line charts and empty break-outs', () => {
    const split = broken({ splitBy: 'rem', breakouts: [{ id: 'b', categories: ['s1'], parts: [thisWeek, part('Older')] }] });
    expect(split.data[0]).toMatchObject({ label: 'Applied · This week', true: 1, false: 0 });
    expect(broken({ x: 'appl', breakouts: [{ id: 'b', categories: ['2026-10'], parts: [part('A')] }] }).data.map((p) => p.label)).toEqual(['Oct 2026', 'Nov 2026']);
    expect(broken({ chartType: 'line', breakouts: [{ id: 'b', categories: ['s1'], parts: [part('A')] }] }).data.map((p) => p.label)).toEqual(['Applied', 'Interviewing', 'Offer']);
    expect(broken({ breakouts: [{ id: 'b', categories: ['s1'], parts: [] }] }).data.map((p) => p.label)).toEqual(['Applied', 'Interviewing', 'Offer']);
  });
});

describe('breakoutPartOf (#81)', () => {
  const ids = new Set(columns.map((c) => c.id));
  const row = rows[2]!; // Fabrikam: applied 2026-11-15, remote, salary 120000

  it('returns the first part whose conditions all (or any) match', () => {
    const parts: ChartBreakoutPart[] = [
      { id: 'p1', name: 'Big and on site', filterMode: 'and', filters: [{ id: 'a', columnId: 'sal', op: 'gt', value: 100000 }, { id: 'b', columnId: 'rem', op: 'unchecked' }] },
      { id: 'p2', name: 'Big or on site', filterMode: 'or', filters: [{ id: 'a', columnId: 'sal', op: 'gt', value: 100000 }, { id: 'b', columnId: 'rem', op: 'unchecked' }] },
    ];
    expect(breakoutPartOf(row, parts, ids)).toBe('p2');
    expect(breakoutPartOf(row, parts.slice(0, 1), ids)).toBe(REST_PART);
  });

  it('skips incomplete conditions and conditions on deleted columns', () => {
    const parts: ChartBreakoutPart[] = [{ id: 'p', name: 'P', filterMode: 'and', filters: [{ id: 'a', columnId: 'gone', op: 'checked' }, { id: 'b', columnId: 'sal', op: 'gt' }] }];
    expect(breakoutPartOf(row, parts, ids)).toBe('p');
  });
});

describe('bar limit (#87)', () => {
  /** Rows with city "Team 1" once, "Team 2" twice, ... up to `n` cities: Team n is the largest. */
  const teams = (n: number): Row[] =>
    Array.from({ length: n }, (_, i) => i + 1).flatMap((t) =>
      Array.from({ length: t }, (_, j) => ({ id: `${t}-${j}`, url: '', lastEditedTime: '', cells: { city: { kind: 'text' as const, value: `Team ${t}` }, sal: { kind: 'number' as const, value: 1 } } })),
    );
  const limited = (n: number, c: Partial<ChartConfig>) => {
    const r = chartData(teams(n), columns, { ...base, x: 'city', ...c });
    if (r.kind !== 'series') throw new Error('expected series');
    return r.data;
  };

  it('is 20 for text and unlimited for selects by default; a number or All overrides it', () => {
    expect(barLimit(base, 'text')).toBe(20);
    expect(barLimit(base, 'select')).toBeNull();
    expect(barLimit(base, 'checkbox')).toBeNull();
    expect(barLimit({ ...base, maxBars: 5 }, 'select')).toBe(5);
    expect(barLimit({ ...base, maxBars: 'all' }, 'text')).toBeNull();
  });

  it('keeps the 19 largest text categories and combines the rest into Other by default', () => {
    const data = limited(43, {});
    expect(data).toHaveLength(20);
    expect(data.at(-1)).toMatchObject({ key: OTHER_KEY, label: 'Other', value: (24 * 25) / 2 }); // Teams 1..24
    expect(data.some((p) => p.label === 'Team 43')).toBe(true);
    expect(data.some((p) => p.label === 'Team 24')).toBe(false);
  });

  it('shows every category with All, and no Other', () => {
    const data = limited(43, { maxBars: 'all' });
    expect(data).toHaveLength(43);
    expect(data.some((p) => p.key === OTHER_KEY)).toBe(false);
  });

  it('leaves the rest out when Other is hidden, keeping the full limit', () => {
    const data = limited(43, { maxBars: 10, hideOther: true });
    expect(data.map((p) => p.label).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `Team ${34 + i}`).sort());
  });

  it('counts the Other bar in the limit, and keeps it last when sorted by value', () => {
    const data = limited(43, { maxBars: 10, sortBy: 'value' });
    expect(data).toHaveLength(10);
    expect(data[0]!.label).toBe('Team 43');
    expect(data.at(-1)!.key).toBe(OTHER_KEY); // Other is the biggest (Teams 1..34) but stays last
  });

  it('leaves the rest out for averages, which cannot be combined', () => {
    const data = limited(30, { aggregation: 'avg', y: 'sal' });
    expect(data).toHaveLength(20);
    expect(data.some((p) => p.key === OTHER_KEY)).toBe(false);
  });

  it('does not touch a chart within its limit, and limits a select when asked', () => {
    expect(limited(5, {})).toHaveLength(5);
    const r = series({ maxBars: 2, hideOther: true }); // Applied 2, Interviewing 1, Offer 1
    expect(r.data.map((p) => p.label)).toEqual(['Applied', 'Interviewing']); // ties keep the earlier category
  });

  it('keeps or drops a broken-out category whole (#81)', () => {
    const part = (id: string, value: string): ChartBreakoutPart => ({ id, name: id, filterMode: 'and', filters: [{ id, columnId: 'title', op: 'contains', value }] });
    const r = series({ maxBars: 2, hideOther: true, breakouts: [{ id: 'b', categories: ['s1'], parts: [part('x', 'Contoso'), part('y', 'Fabrikam')] }] });
    expect(r.data.map((p) => p.label)).toEqual(['Applied · x', 'Applied · y', 'Interviewing']);
  });
});

describe('categoryAxis (#87)', () => {
  const names = Array.from({ length: 43 }, (_, i) => `Team number ${i}`); // 14 characters

  it('stays flat when the names fit and tilts 45° when they do not', () => {
    expect(categoryAxis(['A', 'B'], 600, undefined)).toMatchObject({ angle: 0, minWidth: 0 });
    const tilted = categoryAxis(names, 1000, 'auto');
    expect(tilted.angle).toBe(45);
    expect(tilted.height).toBe(Math.round(14 * AXIS_CHAR_PX * Math.SQRT1_2 + 18));
  });

  it('stays flat before the chart is measured', () => {
    expect(categoryAxis(names, 0, 'auto').angle).toBe(0);
  });

  it('follows a fixed setting and gives each angled name a minimum room', () => {
    expect(categoryAxis(['A'], 600, '90')).toMatchObject({ angle: 90, height: AXIS_CHAR_PX + 14 });
    const tilted = categoryAxis(names, 300, '45');
    expect(tilted.minWidth).toBe(43 * 20 + 84 + tilted.leftPad);
    expect(categoryAxis(names, 300, '90').minWidth).toBe(43 * 16 + 84);
    expect(categoryAxis(names, 1000, 'flat')).toMatchObject({ angle: 0, minWidth: 0 });
  });

  it('makes room on the left for a long first name at 45°, not for a short one or at 90°', () => {
    const long = ['Providence Steam Roller', ...names]; // 23 characters: 161px, capped at 160
    expect(categoryAxis(long, 1000, '45').leftPad).toBe(Math.ceil(MAX_AXIS_LABEL_PX * Math.SQRT1_2) - 64);
    expect(categoryAxis(long, 300, '45').minWidth).toBe(44 * 20 + 84 + categoryAxis(long, 300, '45').leftPad);
    expect(categoryAxis(['Bills', ...names], 1000, '45').leftPad).toBe(0);
    expect(categoryAxis(long, 1000, '90').leftPad).toBe(0);
    expect(categoryAxis(long, 1000, 'flat').leftPad).toBe(0);
  });

  it('caps the room long names take', () => {
    const axis = categoryAxis(['x'.repeat(100)], 400, '90');
    expect(axis.height).toBe(MAX_AXIS_LABEL_PX + 14);
    expect(axis.maxLabelPx).toBe(MAX_AXIS_LABEL_PX);
  });
});

describe('fitLabel (#87)', () => {
  it('keeps a name that fits and cuts one that does not', () => {
    expect(fitLabel('Packers', 100)).toBe('Packers');
    expect(fitLabel('Providence Steam Roller', 70)).toBe('Providenc…');
    expect(fitLabel('Anything', 0)).toBe('A…');
  });
});
