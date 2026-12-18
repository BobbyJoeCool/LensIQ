/**
 * Timeline math (#69): turns rows plus timeline settings into lanes of bars
 * and point markers on one numeric axis. Pure, so every rule is unit-tested
 * here; TimelineView only draws the result.
 *
 * The axis is numeric. Number columns are used as they are; dates become
 * decimal years (2026-07-02 is about 2026.5), so number and date values from
 * different databases (an overlay's Season next to an era's dates) line up.
 */
import type { CellValue, Column, NotionColor, Row, SelectOption, TimelineConfig, TimelineMarkerStyle, TimelineZoom, TimelineOverlay } from '@lensiq/shared';
import { applyQuery, cellNumber, cellText, toDay } from './query';

/** Bar colors when no color column gives one: the chart palette's light-mode slots. */
export const TIMELINE_PALETTE = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100', '#e87ba4', '#008300', '#6250d6', '#e34948'];

/** Notion option colors as solid bar colors, matching the chart palette's hues. */
export const NOTION_HEX: Record<NotionColor, string> = {
  default: '#8a8984',
  gray: '#8a8984',
  brown: '#a0703c',
  orange: '#eb6834',
  yellow: '#eda100',
  green: '#008300',
  blue: '#2a78d6',
  purple: '#6250d6',
  pink: '#e87ba4',
  red: '#e34948',
};

/** Overlay markers with no color column. */
export const MARKER_DEFAULT = '#44403c';

const NONE_LANE = '__none';
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

/** `#RGB` or `#RRGGBB` (any case, surrounding spaces ignored) as `#rrggbb`; anything else null. */
export function normalizeHex(value: string): string | null {
  const s = value.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return null;
}

/** WCAG relative luminance of a `#rrggbb` color. */
export function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast ratio between two `#rrggbb` colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Black or white, whichever reads better on `hex`. */
export function labelColor(hex: string): '#000000' | '#ffffff' {
  return contrastRatio(hex, '#000000') >= contrastRatio(hex, '#ffffff') ? '#000000' : '#ffffff';
}

// ---------------------------------------------------------------------------
// Cell values
// ---------------------------------------------------------------------------

/** A rollup's "show original" list reduced to its first non-empty value; anything else as it is. */
export function scalar(v: CellValue | undefined): CellValue | undefined {
  if (v?.kind !== 'list') return v;
  for (const item of v.value) {
    const s = scalar(item);
    if (s && s.kind !== 'empty' && !(s.kind === 'text' && !s.value) && !(s.kind === 'number' && s.value === null) && !(s.kind === 'date' && !s.value)) return s;
  }
  return undefined;
}

/** A date or date-time as a decimal year, in local time for date-only values. */
export function decimalYear(iso: string): number {
  const day = toDay(iso);
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const startOfYear = Date.UTC(y, 0, 1);
  const length = Date.UTC(y + 1, 0, 1) - startOfYear;
  return y + (Date.UTC(y, m - 1, d) - startOfYear) / length;
}

/** The start of the calendar day after a date, as a decimal year: where an inclusive end stops. */
function dayAfter(iso: string): number {
  const [y, m, d] = toDay(iso).split('-').map(Number) as [number, number, number];
  return decimalYear(new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10));
}

/** The calendar day (YYYY-MM-DD) holding the instant just before a decimal year: the last day an exclusive end covers. */
function dayBefore(value: number): string {
  const y = Math.floor(value);
  const start = Date.UTC(y, 0, 1);
  const ms = Math.round(start + (value - y) * (Date.UTC(y + 1, 0, 1) - start));
  return new Date(ms - 1).toISOString().slice(0, 10);
}

/** The decimal year a decimal year falls in, as YYYY-MM-DD (for labels). */
export function dayOfDecimalYear(value: number): string {
  const y = Math.floor(value);
  const start = Date.UTC(y, 0, 1);
  const date = new Date(start + (value - y) * (Date.UTC(y + 1, 0, 1) - start) + 12 * 3_600_000);
  return date.toISOString().slice(0, 10);
}

type Point = { kind: 'number'; value: number } | { kind: 'date'; value: number; start: string; end: string | null };

/** A cell as a point on the axis: numbers as they are (numeric text too), dates as decimal years. */
export function pointOf(v: CellValue | undefined): Point | null {
  const s = scalar(v);
  if (!s) return null;
  if (s.kind === 'number') return s.value === null || !Number.isFinite(s.value) ? null : { kind: 'number', value: s.value };
  if (s.kind === 'date') return s.value ? { kind: 'date', value: decimalYear(s.value.start), start: s.value.start, end: s.value.end } : null;
  if (s.kind === 'text' && /^\s*-?\d+(\.\d+)?\s*$/.test(s.value)) return { kind: 'number', value: Number(s.value) };
  return null;
}

/** Plain text of a cell for labels; rollup lists are joined. */
export function displayText(v: CellValue | undefined): string {
  return cellText(v).trim();
}

// ---------------------------------------------------------------------------
// The model
// ---------------------------------------------------------------------------

export interface TimelineBar {
  row: Row;
  laneKey: string;
  /** Axis position where the bar starts. */
  from: number;
  /** Axis position where the bar ends (exclusive). */
  to: number;
  /** No end value: runs to now. */
  open: boolean;
  label: string;
  /** The span as text, e.g. `1960–1969` or `1960–present`. */
  span: string;
  color: string;
  textColor: '#000000' | '#ffffff';
  /** Text of the marker drawn at the bar's start, or null for none. */
  marker: string | null;
  /** Sub-row within its lane (bars that overlap stack). */
  sub: number;
}

export interface TimelineMarker {
  overlayId: string;
  row: Row;
  laneKey: string;
  at: number;
  /** The position as text, e.g. `1966` or a date. */
  atText: string;
  style: TimelineMarkerStyle;
  /** Name of the relation column that placed it on this lane (e.g. Winner). */
  role: string;
  color: string;
  /** The option name behind the color (for the legend), or null for the default color. */
  colorName: string | null;
  label: string;
  /** Sub-row it's drawn on: the bar it falls on, or the first. */
  sub: number;
  /** Its place (from 0) among the markers at exactly the same spot on this lane and sub-row. */
  stackIndex: number;
  /** How many markers share that spot (1 when it's alone). */
  stackSize: number;
}

export interface TimelineLane {
  key: string;
  title: string;
  bars: TimelineBar[];
  markers: TimelineMarker[];
  /** Number of sub-rows (at least 1). */
  rows: number;
}

export interface TimelineModel {
  lanes: TimelineLane[];
  /** Visible axis range, or null when nothing has a position. */
  domain: { from: number; to: number } | null;
  /** The axis is in years (number columns read as whole years, or dates). */
  yearAxis: boolean;
  /** Rows (after filters) with no start value. */
  noStart: number;
  /** Overlay rows that link to no visible lane, or have no position. */
  unplaced: number;
}

export interface OverlayInput {
  overlay: TimelineOverlay;
  columns: Column[];
  rows: Row[];
}

interface Options {
  rows: Row[];
  columns: Column[];
  config: TimelineConfig;
  /** Titles of pages a relation lane column links to (relation IDs → title). */
  laneTitles?: Map<string, string>;
  overlays?: OverlayInput[];
  now?: Date;
}

interface LaneRef {
  key: string;
  title: string;
  /** For select lanes: the option's index in the column, to keep Notion's order. */
  rank?: number;
  /** A related page: matched by page ID only, never by title. */
  relation?: boolean;
}

/** The lanes a row belongs to by the lane column: one per related page, select option, or text value. */
function laneRefs(row: Row, column: Column | undefined, laneTitles: Map<string, string>): LaneRef[] {
  if (!column) return [];
  const optionRank = (o: SelectOption) => {
    const i = (column.options ?? []).findIndex((x) => x.id === o.id);
    return i < 0 ? Number.MAX_SAFE_INTEGER : i;
  };
  const refs: LaneRef[] = [];
  const visit = (v: CellValue | undefined) => {
    if (!v) return;
    if (v.kind === 'list') v.value.forEach(visit);
    else if (v.kind === 'relation') v.value.forEach((id) => refs.push({ key: id, title: laneTitles.get(id) ?? 'Untitled', relation: true }));
    else if (v.kind === 'select' && v.value) refs.push({ key: v.value.id, title: v.value.name, rank: optionRank(v.value) });
    else if (v.kind === 'multi_select') v.value.forEach((o) => refs.push({ key: o.id, title: o.name, rank: optionRank(o) }));
    else if (v.kind === 'text' && v.value.trim()) refs.push({ key: `text:${v.value.trim()}`, title: v.value.trim() });
  };
  visit(row.cells[column.id]);
  const seen = new Set<string>();
  return refs.filter((r) => (seen.has(r.key) ? false : (seen.add(r.key), true)));
}

/** A row's bar color from the color column: an option's color or a hex value; null when it gives none. */
function colorOf(row: Row, column: Column | undefined): string | null {
  if (!column) return null;
  const v = scalar(row.cells[column.id]);
  if (v?.kind === 'select' && v.value) {
    const current = column.options?.find((o) => o.id === v.value!.id)?.color ?? v.value.color;
    return NOTION_HEX[current] ?? null;
  }
  if (v?.kind === 'text') return normalizeHex(v.value);
  return null;
}

/** A number for details and spans: exact up to 12 significant digits (drops floating-point noise only). */
function formatNumber(n: number): string {
  return String(Number(n.toPrecision(12)));
}

/** A tick label with as many decimal places as the tick step needs, without trailing zeros. */
function formatTick(n: number, step: number): string {
  const places = Math.min(12, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
  const fixed = n.toFixed(places);
  const text = places > 0 ? fixed.replace(/\.?0+$/, '') : fixed;
  return text === '-0' ? '0' : text;
}

function formatDay(iso: string): string {
  const [y, m, d] = toDay(iso).split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Builds lanes, bars and markers from rows that are already filtered and sorted. */
export function buildTimeline({ rows, columns, config, laneTitles = new Map(), overlays = [], now = new Date() }: Options): TimelineModel {
  const byId = new Map(columns.map((c) => [c.id, c]));
  const startCol = config.start ? byId.get(config.start) : undefined;
  const endCol = config.end ? byId.get(config.end) : undefined;
  const laneCol = config.laneBy ? byId.get(config.laneBy) : undefined;
  const orderCol = config.laneOrder ? byId.get(config.laneOrder) : undefined;
  const colorCol = config.color ? byId.get(config.color) : undefined;
  const markerCol = config.marker ? byId.get(config.marker) : undefined;
  const labelCols = (config.label ?? []).map((id) => byId.get(id)).filter((c): c is Column => !!c);
  const titleCol = columns.find((c) => c.type === 'title');
  const whole = (config.numberScale ?? 'whole') === 'whole';
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const empty: TimelineModel = { lanes: [], domain: null, yearAxis: whole, noStart: 0, unplaced: 0 };
  if (!startCol) return { ...empty, noStart: rows.length };

  type Draft = Omit<TimelineBar, 'color' | 'textColor' | 'sub' | 'laneKey'> & { ownColor: string | null; refs: LaneRef[]; order: number | null; openDecimal: boolean };
  const drafts: Draft[] = [];
  let noStart = 0;
  let sawDate = false;
  let sawNumber = false;

  for (const row of rows) {
    const start = pointOf(row.cells[startCol.id]);
    if (!start) {
      noStart++;
      continue;
    }
    let from: number;
    let to: number;
    let open = false;
    let openDecimal = false;
    let span: string;
    const end = endCol ? pointOf(row.cells[endCol.id]) : null;
    if (start.kind === 'date') {
      sawDate = true;
      from = start.value;
      if (endCol && !end) {
        open = true;
        to = dayAfter(today);
        span = `${formatDay(start.start)} – present`;
      } else if (end) {
        to = end.kind === 'date' ? dayAfter(end.end ?? end.start) : Math.round(end.value) + 1;
        span = `${formatDay(start.start)} – ${end.kind === 'date' ? formatDay(end.end ?? end.start) : formatNumber(Math.round(end.value))}`;
      } else {
        // No end column: a date range uses its own end; a single date is one day.
        to = dayAfter(start.end ?? start.start);
        span = start.end ? `${formatDay(start.start)} – ${formatDay(start.end)}` : formatDay(start.start);
      }
    } else if (whole) {
      sawNumber = true;
      from = Math.round(start.value);
      if (endCol && !end) {
        open = true;
        to = now.getFullYear() + 1;
      } else if (end) {
        to = (end.kind === 'date' ? new Date(`${toDay(end.end ?? end.start)}T12:00:00`).getFullYear() : Math.round(end.value)) + 1;
      } else {
        to = from + 1;
      }
      to = Math.max(to, from + 1);
      span = open ? `${from}–present` : to - 1 === from ? String(from) : `${from}–${to - 1}`;
    } else {
      sawNumber = true;
      from = start.value;
      if (endCol && !end) {
        open = true;
        openDecimal = true;
        to = from; // resolved to the data's end below
        span = `${formatNumber(from)}–present`;
      } else {
        to = end ? end.value : from;
        span = to === from ? formatNumber(from) : `${formatNumber(from)}–${formatNumber(to)}`;
      }
    }
    if (to < from) to = from;

    const labelText = labelCols.map((c) => displayText(row.cells[c.id])).filter(Boolean).join(' ');
    const title = titleCol ? displayText(row.cells[titleCol.id]) : '';
    const label = labelText || title || 'Untitled';
    const refs = laneCol ? laneRefs(row, laneCol, laneTitles) : [{ key: row.id, title: label }];
    const markerText = markerCol ? displayText(scalar(row.cells[markerCol.id])) : '';
    drafts.push({
      row,
      from,
      to,
      open,
      openDecimal,
      label,
      span,
      marker: markerText || null,
      ownColor: colorOf(row, colorCol),
      refs: refs.length ? refs : [{ key: NONE_LANE, title: `No ${laneCol?.name ?? 'lane'}` }],
      order: orderCol ? cellNumber(scalar(row.cells[orderCol.id]) ?? undefined) : null,
    });
  }

  const yearAxis = sawDate || (sawNumber && whole);

  // ---- Overlay markers (positions first; lanes are matched once lanes exist) ----
  type MarkerDraft = Omit<TimelineMarker, 'sub' | 'laneKey' | 'stackIndex' | 'stackSize'> & { keys: { key: string; title?: string }[] };
  const markerDrafts: MarkerDraft[] = [];
  let unplaced = 0;
  for (const { overlay, columns: oCols, rows: oRows } of overlays) {
    const oById = new Map(oCols.map((c) => [c.id, c]));
    const atCol = overlay.at ? oById.get(overlay.at) : undefined;
    if (!atCol) {
      unplaced += oRows.length;
      continue;
    }
    const oColor = overlay.colorBy ? oById.get(overlay.colorBy) : undefined;
    const oLabel = overlay.label.map((id) => oById.get(id)).filter((c): c is Column => !!c);
    const oTitle = oCols.find((c) => c.type === 'title');
    const filtered = applyQuery(oRows, oCols, { filters: overlay.filters, filterMode: overlay.filterMode, sorts: [] }).rows;
    for (const row of filtered) {
      const p = pointOf(row.cells[atCol.id]);
      if (!p) {
        unplaced++;
        continue;
      }
      // A whole year's marker sits in the middle of its year.
      const at = p.kind === 'number' && whole ? Math.round(p.value) + 0.5 : p.value;
      const atText = p.kind === 'date' ? formatDay(p.start) : formatNumber(whole ? Math.round(p.value) : p.value);
      const label = oLabel.map((c) => displayText(row.cells[c.id])).filter(Boolean).join(' · ') || (oTitle ? displayText(row.cells[oTitle.id]) : '') || 'Untitled';
      const ownColor = colorOf(row, oColor);
      const color = ownColor ?? MARKER_DEFAULT;
      const colorCell = oColor ? scalar(row.cells[oColor.id]) : undefined;
      const colorName = ownColor && colorCell?.kind === 'select' && colorCell.value ? colorCell.value.name : null;
      let placedAny = false;
      for (const lane of overlay.lanes) {
        const col = oById.get(lane.columnId);
        if (!col) continue;
        const refs = laneRefs(row, col, new Map());
        if (!refs.length) continue;
        placedAny = true;
        markerDrafts.push({ overlayId: overlay.id, row, at, atText, style: lane.style, role: col.name, color, colorName, label, keys: refs.map((r) => ({ key: r.key, title: r.relation ? undefined : r.title })) });
      }
      if (!placedAny) unplaced++;
    }
  }

  // ---- Domain ----
  // Only markers that can land on a lane count: one linking to no lane would stretch the axis for nothing.
  const laneKeys = new Set(drafts.flatMap((d) => d.refs.map((r) => r.key)));
  const laneTitleSet = new Set(drafts.flatMap((d) => d.refs.map((r) => r.title.toLowerCase())));
  const placeable = (m: MarkerDraft) => m.keys.some((k) => laneKeys.has(k.key) || (!!k.title && laneTitleSet.has(k.title.toLowerCase())));
  const positions: number[] = [];
  for (const d of drafts) positions.push(d.from, d.to);
  for (const m of markerDrafts) if (placeable(m)) positions.push(m.at);
  if (!positions.length) return { ...empty, yearAxis, noStart, unplaced };
  const dataMax = Math.max(...positions);
  for (const d of drafts) if (d.openDecimal) d.to = Math.max(d.from, dataMax);
  let from = Math.min(...positions);
  let to = Math.max(...drafts.map((d) => d.to), ...markerDrafts.filter(placeable).map((m) => m.at), from);
  if (sawDate && to - from < 3) {
    // A short date range snaps to whole months, so it isn't stretched to whole years.
    const monthStart = (v: number) => decimalYear(`${dayOfDecimalYear(v).slice(0, 7)}-01`);
    from = monthStart(from);
    const last = dayBefore(to);
    const [y, m] = last.split('-').map(Number) as [number, number];
    to = decimalYear(m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`);
  } else if (yearAxis) {
    from = Math.floor(from);
    to = Math.ceil(to);
  }
  const rangeFrom = config.range?.from ?? null;
  const rangeTo = config.range?.to ?? null;
  if (rangeFrom !== null) from = rangeFrom;
  // On a year axis the range is in years and its end year is included, like whole-year bars.
  if (rangeTo !== null) to = yearAxis ? rangeTo + 1 : rangeTo;
  if (to <= from) to = from + (yearAxis ? 1 : Math.max(1, Math.abs(from) * 0.01));
  const domain = { from, to };

  // ---- Lanes ----
  interface LaneDraft extends LaneRef {
    order: number | null;
    bars: Draft[];
    seq: number;
  }
  const lanesByKey = new Map<string, LaneDraft>();
  const visible = (d: Draft) => (d.to > domain.from && d.from < domain.to) || (d.from === d.to && d.from >= domain.from && d.from <= domain.to);
  for (const d of drafts) {
    if (!visible(d)) continue;
    for (const ref of d.refs) {
      let lane = lanesByKey.get(ref.key);
      if (!lane) {
        lane = { ...ref, order: null, bars: [], seq: lanesByKey.size };
        lanesByKey.set(ref.key, lane);
      }
      lane.bars.push(d);
      if (d.order !== null && (lane.order === null || d.order < lane.order)) lane.order = d.order;
    }
  }
  const lanes = [...lanesByKey.values()].sort((a, b) => {
    if (a.key === NONE_LANE || b.key === NONE_LANE) return a.key === NONE_LANE ? (b.key === NONE_LANE ? 0 : 1) : -1;
    if (a.order !== null || b.order !== null) {
      if (a.order === null) return 1;
      if (b.order === null) return -1;
      if (a.order !== b.order) return a.order - b.order;
    }
    if (!laneCol) return a.seq - b.seq; // one lane per row: keep the view's sort
    if (a.rank !== undefined && b.rank !== undefined && a.rank !== b.rank) return a.rank - b.rank;
    return collator.compare(a.title, b.title) || a.seq - b.seq;
  });

  const titleIndex = new Map<string, string>();
  for (const l of lanes) titleIndex.set(l.title.toLowerCase(), l.key);

  const result: TimelineLane[] = lanes.map((lane, laneIndex) => {
    const fallback = TIMELINE_PALETTE[laneIndex % TIMELINE_PALETTE.length]!;
    const sorted = [...lane.bars].sort((a, b) => a.from - b.from || a.to - b.to);
    // Each sub-row's last bar. A bar may follow one that ends where it starts, but a point
    // bar (drawn a few pixels wide) is only followed by a bar that starts after it.
    const slots: { end: number; point: boolean }[] = [];
    const bars: TimelineBar[] = sorted.map((d) => {
      let sub = slots.findIndex((slot) => (slot.point ? slot.end < d.from : slot.end <= d.from)); // exact: no tolerance to swamp tiny values
      if (sub < 0) sub = slots.length;
      slots[sub] = { end: d.to, point: d.from === d.to };
      const color = d.ownColor ?? fallback;
      return { row: d.row, laneKey: lane.key, from: d.from, to: d.to, open: d.open, label: d.label, span: d.span, marker: d.marker, color, textColor: labelColor(color), sub };
    });
    return { key: lane.key, title: lane.title, bars, markers: [], rows: Math.max(1, slots.length) };
  });

  // ---- Place markers on lanes: by related page / option ID, or by matching title (text and select values only) ----
  const laneByKey = new Map(result.map((l) => [l.key, l]));
  for (const m of markerDrafts) {
    let placed = false;
    if (m.at >= domain.from && m.at <= domain.to) {
      for (const k of m.keys) {
        const lane = laneByKey.get(k.key) ?? (k.title ? laneByKey.get(titleIndex.get(k.title.toLowerCase()) ?? '') : undefined);
        if (!lane) continue;
        const onBar = lane.bars.find((b) => m.at >= b.from && m.at < b.to);
        const { keys: _keys, ...rest } = m;
        lane.markers.push({ ...rest, laneKey: lane.key, sub: onBar?.sub ?? 0, stackIndex: 0, stackSize: 1 });
        placed = true;
      }
    }
    if (!placed) unplaced++;
  }
  for (const lane of result) {
    lane.markers.sort((a, b) => a.at - b.at); // stable: same-spot markers keep overlay and row order
    const spots = new Map<string, TimelineMarker[]>();
    for (const m of lane.markers) {
      const key = `${m.at}:${m.sub}`;
      spots.set(key, [...(spots.get(key) ?? []), m]);
    }
    for (const group of spots.values()) group.forEach((m, i) => ((m.stackIndex = i), (m.stackSize = group.length)));
  }

  return { lanes: result, domain, yearAxis, noStart, unplaced };
}

// ---------------------------------------------------------------------------
// Axis
// ---------------------------------------------------------------------------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * 10 to a whole-number power, correctly rounded on every JavaScript engine.
 * `10 ** -4` is not: some V8 versions (Node 22) give 0.00009999999999999999.
 * A negative power is computed as 1 over an exact integer instead (#84).
 *
 * @param exponent - A whole number.
 * @returns 10 to that power.
 */
function pow10(exponent: number): number {
  return exponent < 0 ? 1 / 10 ** -exponent : 10 ** exponent;
}

/**
 * A "nice" step (1, 2 or 5 times a power of ten) that gives at most `maxTicks` ticks over `span`.
 *
 * @param span - The width of the range to tick.
 * @param maxTicks - The most ticks wanted.
 * @returns The step.
 */
export function niceStep(span: number, maxTicks: number): number {
  const raw = span / Math.max(1, maxTicks);
  const power = pow10(Math.floor(Math.log10(raw)));
  for (const m of [1, 2, 5, 10]) if (m * power >= raw) return m * power;
  return 10 * power;
}

/**
 * Tick positions and labels for the axis. Year axes tick on whole years (or
 * on months when the range is under two years); other number axes on nice
 * steps.
 */
export function axisTicks(domain: { from: number; to: number }, yearAxis: boolean, maxTicks: number): { at: number; label: string }[] {
  const span = domain.to - domain.from;
  if (span <= 0) return [];
  if (yearAxis && span < 2) {
    const ticks: { at: number; label: string }[] = [];
    const months = Math.ceil(span * 12);
    const step = Math.max(1, Math.ceil(months / Math.max(1, maxTicks)));
    const firstYear = Math.floor(domain.from);
    for (let i = 0; i <= (Math.ceil(domain.to) - firstYear) * 12; i += step) {
      const y = firstYear + Math.floor(i / 12);
      const m = i % 12;
      const at = decimalYear(`${y}-${String(m + 1).padStart(2, '0')}-01`);
      if (at < domain.from - 1e-9 || at > domain.to + 1e-9) continue;
      ticks.push({ at, label: m === 0 ? `${MONTHS[m]} ${y}` : MONTHS[m]! });
    }
    return ticks;
  }
  const step = yearAxis ? Math.max(1, niceStep(span, maxTicks)) : niceStep(span, maxTicks);
  // Ticks by integer index, with tolerances in steps (not absolute), and capped: a step too
  // small to change a huge value, or a tiny range, can't loop forever or flood the axis.
  const first = Math.ceil(domain.from / step - 1e-6);
  const last = Math.floor(domain.to / step + 1e-6);
  const count = Math.min(Math.max(0, last - first), 2 * Math.max(1, maxTicks));
  const ticks: { at: number; label: string }[] = [];
  for (let i = 0; i <= count; i++) {
    const at = (first + i) * step;
    if (ticks.length && at <= ticks[ticks.length - 1]!.at) continue; // not representable: skip
    ticks.push({ at, label: formatTick(at, step) });
  }
  return ticks;
}

// ---------------------------------------------------------------------------
// Settings helpers
// ---------------------------------------------------------------------------

/** Column IDs a timeline's own settings point at (not overlays: those are other databases). */
export function timelineColumns(config: TimelineConfig): string[] {
  return [config.start, config.end, config.laneBy, config.laneOrder, config.color, config.marker, ...(config.label ?? [])].filter((x): x is string => !!x);
}

/** Removes references to columns that no longer exist from a timeline's own settings. */
export function cleanTimeline(config: TimelineConfig, ok: Set<string>): TimelineConfig {
  const keep = (id: string | null) => (id && ok.has(id) ? id : null);
  return {
    ...config,
    start: keep(config.start),
    end: keep(config.end),
    laneBy: keep(config.laneBy),
    laneOrder: keep(config.laneOrder),
    color: keep(config.color),
    marker: keep(config.marker),
    label: (config.label ?? []).filter((id) => ok.has(id)),
  };
}

/** Column IDs an overlay points at in its own database. */
export function overlayColumns(overlay: TimelineOverlay): string[] {
  return [overlay.at, overlay.colorBy, ...overlay.lanes.map((l) => l.columnId), ...overlay.label, ...overlay.filters.map((f) => f.columnId)].filter((x): x is string => !!x);
}

/** Removes references to columns that no longer exist in the overlay's database. */
export function cleanOverlay(overlay: TimelineOverlay, ok: Set<string>): TimelineOverlay {
  return {
    ...overlay,
    at: overlay.at && ok.has(overlay.at) ? overlay.at : null,
    colorBy: overlay.colorBy && ok.has(overlay.colorBy) ? overlay.colorBy : null,
    lanes: overlay.lanes.filter((l) => ok.has(l.columnId)),
    label: overlay.label.filter((id) => ok.has(id)),
    filters: overlay.filters.filter((f) => ok.has(f.columnId)),
  };
}

/** Zoom levels (#82), in order: fit, then 2× to 16× the fitted width. */
export const ZOOM_LEVELS: readonly TimelineZoom[] = [1, 2, 4, 8, 16];

/**
 * How a zoom level reads in the settings and on the chart.
 * @param zoom The level.
 * @returns "Fit" for 1, else e.g. "4×".
 */
export const zoomLabel = (zoom: TimelineZoom) => (zoom === 1 ? 'Fit' : `${zoom}×`);

/**
 * The next zoom level in or out (#82), staying within the levels.
 * @param zoom The current level (missing or unknown counts as fit).
 * @param by 1 to zoom in, -1 to zoom out.
 * @returns The new level.
 */
export function stepZoom(zoom: TimelineZoom | undefined, by: 1 | -1): TimelineZoom {
  const i = Math.max(0, ZOOM_LEVELS.indexOf(zoom ?? 1));
  return ZOOM_LEVELS[Math.max(0, Math.min(ZOOM_LEVELS.length - 1, i + by))]!;
}

/** Narrowest a year may be drawn; past this the chart scrolls sideways. */
export const MIN_PX_PER_YEAR = 9;
/** Narrowest a year may be drawn when the whole range is under three years. */
export const MIN_PX_PER_SHORT_YEAR = 480;

/**
 * Width of the chart area in pixels (#69, #82). At fit it fills the room
 * available, but a year axis never gets narrower than a minimum per year (a
 * few pixels for a century, room for months under three years); zoom then
 * multiplies that fitted width, and the chart scrolls sideways.
 * @param input.available Pixels available beside the lane names.
 * @param input.span Length of the axis, in years for a year axis.
 * @param input.yearAxis Whether the axis is in years (numbers or dates).
 * @param input.zoom Zoom level; missing means fit.
 * @returns The width, rounded to whole pixels.
 */
export function chartWidth({ available, span, yearAxis, zoom }: { available: number; span: number; yearAxis: boolean; zoom?: TimelineZoom }): number {
  const pxPerYear = span < 3 ? MIN_PX_PER_SHORT_YEAR : MIN_PX_PER_YEAR;
  const fit = yearAxis ? Math.max(available, span * pxPerYear) : available;
  return Math.round(fit * (ZOOM_LEVELS.includes(zoom ?? 1) ? (zoom ?? 1) : 1));
}
