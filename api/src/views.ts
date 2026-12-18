/**
 * Saved views and dashboards. Views store column IDs, never names, so a
 * renamed column keeps working; a view pointing at a deleted column is
 * flagged by the web app rather than rejected here.
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  BoardConfig,
  CalendarConfig,
  ChartConfig,
  Dashboard,
  DashboardTile,
  Schema,
  TableConfig,
  TimelineConfig,
  View,
  ViewConfig,
  ViewType,
} from '@lensiq/shared';
import { AppError } from './errors.js';

const MAX_CONFIG_BYTES = 64 * 1024;

export const VIEW_TYPES: readonly ViewType[] = ['table', 'board', 'chart', 'calendar', 'timeline'];

/** Sensible starting settings for a new view, using the schema to pick columns. */
export function defaultConfig(type: ViewType, schema: Schema): ViewConfig {
  const base = { filters: [], filterMode: 'and' as const, sorts: [] };
  const firstOf = (...types: string[]) => schema.columns.find((c) => types.includes(c.type))?.id ?? null;
  if (type === 'table') return { ...base, hidden: [] } satisfies TableConfig;
  if (type === 'calendar') {
    return { ...base, dateColumn: firstOf('date', 'created_time', 'last_edited_time'), colorBy: firstOf('status') } satisfies CalendarConfig;
  }
  if (type === 'board') {
    return { ...base, groupBy: firstOf('status', 'select'), cardFields: [], hideEmptyGroups: false } satisfies BoardConfig;
  }
  if (type === 'timeline') {
    return {
      ...base,
      start: firstOf('date') ?? firstOf('number'),
      end: null,
      numberScale: 'whole',
      laneBy: null,
      laneOrder: null,
      label: [],
      color: null,
      marker: null,
      overlays: [],
      markerOverlap: 'stack',
      range: { from: null, to: null },
    } satisfies TimelineConfig;
  }
  return {
    ...base,
    chartType: 'bar',
    x: firstOf('status', 'select', 'date', 'checkbox'),
    dateGrouping: 'month',
    aggregation: 'count',
    y: null,
    splitBy: null,
    horizontal: false,
    stacked: false,
    cumulative: false,
    sortBy: 'x',
    hideEmpty: false,
  } satisfies ChartConfig;
}

/** Shallow structural check; the web app ignores parts that reference missing columns. */
export function checkConfig(type: ViewType, config: unknown): ViewConfig {
  const fail = (why: string): never => {
    throw new AppError(400, 'bad_view', `Invalid ${type} view settings: ${why}.`);
  };
  if (!config || typeof config !== 'object' || Array.isArray(config)) fail('expected an object');
  const c = config as Record<string, unknown>;
  if (!Array.isArray(c.filters)) fail('filters must be a list');
  if (!Array.isArray(c.sorts)) fail('sorts must be a list');
  if (c.filterMode !== 'and' && c.filterMode !== 'or') fail('filterMode must be "and" or "or"');
  if (type === 'table' && !Array.isArray(c.hidden)) fail('hidden must be a list');
  if (type === 'board' && !Array.isArray(c.cardFields)) fail('cardFields must be a list');
  if (type === 'chart' && !['bar', 'line', 'area', 'pie', 'stat'].includes(c.chartType as string)) fail('unknown chart type');
  if (type === 'chart') checkBreakouts(c.breakouts, fail);
  if (type === 'chart') checkChartDisplay(c, fail);
  if (type === 'timeline') checkTimeline(c, fail);
  if (JSON.stringify(c).length > MAX_CONFIG_BYTES) fail('too large');
  return c as unknown as ViewConfig;
}

const isList = (v: unknown): v is unknown[] => Array.isArray(v);
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isColumnRef = (v: unknown) => v === null || v === undefined || typeof v === 'string';
const isBound = (v: unknown) => v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v));

/** Most categories a chart's bar limit (#87) can be set to. */
export const MAX_BARS_LIMIT = 500;

/**
 * A chart's bar limit, Other setting and label angle (#87). Each may be missing.
 * @param c The chart settings sent.
 * @param fail Throws the 400 error with a reason.
 * @throws AppError (400) when a value is out of range or of the wrong type.
 */
function checkChartDisplay(c: Record<string, unknown>, fail: (why: string) => never): void {
  const m = c.maxBars;
  if (m !== undefined && m !== null && m !== 'all' && !(typeof m === 'number' && Number.isInteger(m) && m >= 2 && m <= MAX_BARS_LIMIT)) {
    fail(`maxBars must be "all" or a whole number from 2 to ${MAX_BARS_LIMIT}`);
  }
  if (c.hideOther !== undefined && typeof c.hideOther !== 'boolean') fail('hideOther must be true or false');
  if (c.labelAngle !== undefined && !['auto', 'flat', '45', '90'].includes(c.labelAngle as string)) fail('labelAngle must be "auto", "flat", "45" or "90"');
}

/** Most break-outs one chart can have, and most parts in one break-out (#81). */
export const MAX_BREAKOUTS = 10;
export const MAX_BREAKOUT_PARTS = 8;

/**
 * Chart break-outs (#81): a list of `{ id, categories, parts }`, each part a
 * named set of conditions. Missing is fine (no break-outs).
 * @param b The `breakouts` value sent.
 * @param fail Throws the 400 error with a reason.
 */
function checkBreakouts(b: unknown, fail: (why: string) => never): void {
  if (b === undefined) return;
  if (!isList(b)) fail('breakouts must be a list');
  if (b.length > MAX_BREAKOUTS) fail(`a chart can have up to ${MAX_BREAKOUTS} break-outs`);
  for (const x of b) {
    if (!isObject(x) || typeof x.id !== 'string') fail('each break-out must be an object with an id');
    if (!isList(x.categories) || !x.categories.every((k) => typeof k === 'string')) fail('break-out categories must be a list of category keys');
    if (!isList(x.parts)) fail('break-out parts must be a list');
    if (x.parts.length > MAX_BREAKOUT_PARTS) fail(`a break-out can have up to ${MAX_BREAKOUT_PARTS} parts`);
    for (const p of x.parts) {
      if (!isObject(p) || typeof p.id !== 'string' || typeof p.name !== 'string') fail('each break-out part needs an id and a name');
      if (!isList(p.filters)) fail('break-out part filters must be a list');
      if (p.filterMode !== 'and' && p.filterMode !== 'or') fail('break-out part filterMode must be "and" or "or"');
    }
  }
}

/** Timeline settings (#69): the shapes the web app relies on. Column IDs that no longer exist are flagged there, not here. */
function checkTimeline(c: Record<string, unknown>, fail: (why: string) => never): void {
  for (const key of ['start', 'end', 'laneBy', 'laneOrder', 'color', 'marker']) {
    if (!isColumnRef(c[key])) fail(`${key} must be a column ID or null`);
  }
  if (c.numberScale !== undefined && c.numberScale !== 'whole' && c.numberScale !== 'decimal') fail('numberScale must be "whole" or "decimal"');
  if (c.markerOverlap !== undefined && !['stack', 'side', 'group'].includes(c.markerOverlap as string)) fail('markerOverlap must be "stack", "side" or "group"');
  if (c.zoom !== undefined && ![1, 2, 4, 8, 16].includes(c.zoom as number)) fail('zoom must be 1, 2, 4, 8 or 16');
  if (!isList(c.label) || !c.label.every((x) => typeof x === 'string')) fail('label must be a list of column IDs');
  if (c.range !== undefined && (!isObject(c.range) || !isBound(c.range.from) || !isBound(c.range.to))) fail('range must be { from, to } with numbers or null');
  if (!isList(c.overlays)) fail('overlays must be a list');
  if (c.overlays.length > 10) fail('a timeline can have up to 10 overlays');
  for (const o of c.overlays) {
    if (!isObject(o)) fail('each overlay must be an object');
    if (typeof o.databaseId !== 'string' || !o.databaseId) fail('each overlay needs a databaseId');
    if (!isColumnRef(o.at) || !isColumnRef(o.colorBy)) fail('overlay at and colorBy must be column IDs or null');
    if (!isList(o.lanes) || !o.lanes.every((l) => isObject(l) && typeof l.columnId === 'string' && (l.style === 'filled' || l.style === 'hollow'))) {
      fail('overlay lanes must be a list of { columnId, style: "filled" | "hollow" }');
    }
    if (!isList(o.label) || !o.label.every((x) => typeof x === 'string')) fail('overlay label must be a list of column IDs');
    if (!isList(o.filters)) fail('overlay filters must be a list');
    if (o.filterMode !== 'and' && o.filterMode !== 'or') fail('overlay filterMode must be "and" or "or"');
  }
}

interface ViewRecord {
  id: string;
  data_source_id: string;
  name: string;
  type: ViewType;
  config: string;
  position: number;
  created_at: string;
  updated_at: string;
}

interface DashboardRecord {
  id: string;
  name: string;
  tiles: string;
  position: number;
  created_at: string;
  updated_at: string;
}

const toView = (r: ViewRecord): View => ({
  id: r.id,
  databaseId: r.data_source_id,
  name: r.name,
  type: r.type,
  config: JSON.parse(r.config) as ViewConfig,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

const toDashboard = (r: DashboardRecord): Dashboard => ({
  id: r.id,
  name: r.name,
  position: r.position,
  tiles: JSON.parse(r.tiles) as DashboardTile[],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/**
 * Trims a view, dashboard or folder name and checks it is 1 to 100 characters.
 * @param name The name as sent by the client.
 * @param what What is being named, for the error message (e.g. `view`).
 * @returns The trimmed name.
 * @throws AppError 400 `bad_name` when it is empty or too long.
 */
export function cleanName(name: unknown, what: string): string {
  const n = typeof name === 'string' ? name.trim() : '';
  if (!n) throw new AppError(400, 'bad_name', `A ${what} needs a name.`);
  if (n.length > 100) throw new AppError(400, 'bad_name', `${what[0]!.toUpperCase()}${what.slice(1)} names can be up to 100 characters.`);
  return n;
}

export class ViewRepo {
  constructor(private readonly db: Database.Database) {}

  list(databaseId?: string): View[] {
    const rows = databaseId
      ? this.db.prepare(`SELECT * FROM views WHERE data_source_id = ? ORDER BY position, created_at`).all(databaseId)
      : this.db.prepare(`SELECT * FROM views ORDER BY data_source_id, position, created_at`).all();
    return (rows as ViewRecord[]).map(toView);
  }

  get(id: string): View {
    const r = this.db.prepare(`SELECT * FROM views WHERE id = ?`).get(id) as ViewRecord | undefined;
    if (!r) throw new AppError(404, 'view_not_found', 'That view no longer exists.');
    return toView(r);
  }

  create(input: { databaseId: string; name: string; type: ViewType; config: ViewConfig }): View {
    if (!VIEW_TYPES.includes(input.type)) throw new AppError(400, 'bad_view', 'Unknown view type.');
    const name = cleanName(input.name, 'view');
    const config = checkConfig(input.type, input.config);
    const now = new Date().toISOString();
    const max = this.db.prepare(`SELECT MAX(position) AS m FROM views WHERE data_source_id = ?`).get(input.databaseId) as {
      m: number | null;
    };
    const id = randomUUID();
    this.db
      .prepare(
        `INSERT INTO views (id, data_source_id, name, type, config, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, input.databaseId, name, input.type, JSON.stringify(config), (max.m ?? -1) + 1, now, now);
    return this.get(id);
  }

  update(id: string, patch: { name?: string; config?: ViewConfig; position?: number }): View {
    const view = this.get(id);
    const name = patch.name !== undefined ? cleanName(patch.name, 'view') : view.name;
    const config = patch.config !== undefined ? checkConfig(view.type, patch.config) : view.config;
    this.db.transaction(() => {
      if (patch.position !== undefined && patch.position !== view.position) this.move(view, patch.position);
      this.db
        .prepare(`UPDATE views SET name = ?, config = ?, updated_at = ? WHERE id = ?`)
        .run(name, JSON.stringify(config), new Date().toISOString(), id);
    })();
    return this.get(id);
  }

  /** Moves a view to a new tab index and renumbers its siblings. */
  private move(view: View, to: number): void {
    const siblings = this.list(view.databaseId).filter((v) => v.id !== view.id);
    const index = Math.max(0, Math.min(Math.trunc(to), siblings.length));
    siblings.splice(index, 0, view);
    const set = this.db.prepare(`UPDATE views SET position = ? WHERE id = ?`);
    siblings.forEach((v, i) => set.run(i, v.id));
  }

  /** Deletes a view and removes it from every dashboard. */
  delete(id: string, dashboards: DashboardRepo): void {
    this.get(id);
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM views WHERE id = ?`).run(id);
      dashboards.removeView(id);
    })();
  }
}

const TILE_SIZES = new Set(['small', 'medium', 'large', 'full']);
const TILE_HEIGHTS = new Set(['short', 'standard', 'tall']);

export class DashboardRepo {
  constructor(private readonly db: Database.Database) {}

  list(): Dashboard[] {
    return (this.db.prepare(`SELECT * FROM dashboards ORDER BY position, created_at`).all() as DashboardRecord[]).map(toDashboard);
  }

  get(id: string): Dashboard {
    const r = this.db.prepare(`SELECT * FROM dashboards WHERE id = ?`).get(id) as DashboardRecord | undefined;
    if (!r) throw new AppError(404, 'dashboard_not_found', 'That dashboard no longer exists.');
    return toDashboard(r);
  }

  create(name: string): Dashboard {
    const id = randomUUID();
    const now = new Date().toISOString();
    const max = this.db.prepare(`SELECT MAX(position) AS m FROM dashboards`).get() as { m: number | null };
    this.db
      .prepare(`INSERT INTO dashboards (id, name, tiles, position, created_at, updated_at) VALUES (?, ?, '[]', ?, ?, ?)`)
      .run(id, cleanName(name, 'dashboard'), (max.m ?? -1) + 1, now, now);
    return this.get(id);
  }

  update(id: string, patch: { name?: string; tiles?: DashboardTile[]; position?: number }, viewExists: (viewId: string) => boolean): Dashboard {
    const d = this.get(id);
    const name = patch.name !== undefined ? cleanName(patch.name, 'dashboard') : d.name;
    let tiles = d.tiles;
    if (patch.tiles !== undefined) {
      if (!Array.isArray(patch.tiles) || patch.tiles.length > 100) throw new AppError(400, 'bad_tiles', 'Tiles must be a list of up to 100.');
      tiles = patch.tiles.map((t) => {
        if (!t || typeof t.viewId !== 'string' || !viewExists(t.viewId)) {
          throw new AppError(400, 'bad_tiles', 'A tile points at a view that doesn’t exist.');
        }
        return {
          id: typeof t.id === 'string' && t.id ? t.id : randomUUID(),
          viewId: t.viewId,
          size: TILE_SIZES.has(t.size) ? t.size : 'medium',
          height: t.height && TILE_HEIGHTS.has(t.height) ? t.height : 'standard',
        };
      });
    }
    this.db.transaction(() => {
      if (patch.position !== undefined && patch.position !== d.position) this.move(d, patch.position);
      this.db
        .prepare(`UPDATE dashboards SET name = ?, tiles = ?, updated_at = ? WHERE id = ?`)
        .run(name, JSON.stringify(tiles), new Date().toISOString(), id);
    })();
    return this.get(id);
  }

  /** Moves a dashboard to a new index in the sidebar and renumbers the rest (#50). */
  private move(dashboard: Dashboard, to: number): void {
    const others = this.list().filter((x) => x.id !== dashboard.id);
    const index = Math.max(0, Math.min(Math.trunc(to), others.length));
    others.splice(index, 0, dashboard);
    const set = this.db.prepare(`UPDATE dashboards SET position = ? WHERE id = ?`);
    others.forEach((x, i) => set.run(i, x.id));
  }

  delete(id: string): void {
    this.get(id);
    this.db.prepare(`DELETE FROM dashboards WHERE id = ?`).run(id);
  }

  /** Drops tiles for a deleted view (or views of a removed database). */
  removeView(viewId: string): void {
    for (const d of this.list()) {
      const tiles = d.tiles.filter((t) => t.viewId !== viewId);
      if (tiles.length !== d.tiles.length) {
        this.db.prepare(`UPDATE dashboards SET tiles = ?, updated_at = ? WHERE id = ?`).run(JSON.stringify(tiles), new Date().toISOString(), d.id);
      }
    }
  }
}
