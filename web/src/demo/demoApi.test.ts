import { describe, expect, it } from 'vitest';
import type { Dashboard, DatabaseSummary, ExportFile, Folder, ImportResult, Row, RowsResponse, View } from '@lensiq/shared';
import { DemoServer } from './demoApi';
import type { TimelineConfig } from '@lensiq/shared';
import { buildTimeline } from '../views/timeline';
import { chartData } from '../views/chart';
import { applyQuery } from '../views/query';
import { BILLS_ID, JOBS_ID, MILESTONES_ID, PHASES_ID, ROADMAP_FOLDER_ID } from './sampleData';

const now = new Date('2026-11-18T12:00:00');
const call = (s: DemoServer, method: string, path: string, body?: unknown) => s.handle(method, new URL(`https://x.github.io/LensIQ${path}`), body);

describe('DemoServer', () => {
  it('lists sample databases, rows, views and dashboards', () => {
    const s = new DemoServer(now);
    expect((call(s, 'GET', '/api/databases').body as { name: string }[]).map((d) => d.name)).toEqual(['Job Search Tracker', 'Household Bills', 'Contacts', 'Roadmap Phases', 'Projects', 'Milestones']);
    const rows = call(s, 'GET', `/api/databases/${JOBS_ID}/rows?sync=none`).body as RowsResponse;
    expect(rows.rows.length).toBeGreaterThan(10);
    expect(rows.rows[0]!.cells.days).toMatchObject({ kind: 'number' }); // computed formula
    expect((call(s, 'GET', `/api/views?databaseId=${BILLS_ID}`).body as View[]).map((v) => v.type)).toContain('calendar');
    expect((call(s, 'GET', '/api/dashboards').body as Dashboard[]).map((d) => d.name)).toEqual(['Job Search', 'Friday Review', 'Roadmap']);
  });

  it('edits cells, creates select options, refuses read-only columns and empty statuses', () => {
    const s = new DemoServer(now);
    const first = (call(s, 'GET', `/api/databases/${JOBS_ID}/rows`).body as RowsResponse).rows[0]!;
    const edited = call(s, 'PATCH', `/api/databases/${JOBS_ID}/rows/${first.id}`, {
      columnId: 'tags',
      value: { kind: 'multi_select', value: [{ id: '', name: 'Contract', color: 'default' }] },
      expected: first.cells.tags,
    });
    expect((edited.body as Row).cells.tags).toMatchObject({ value: [{ name: 'Contract' }] });
    const schema = (call(s, 'GET', `/api/databases/${JOBS_ID}`).body as RowsResponse['database']).schema;
    expect(schema.columns.find((c) => c.id === 'tags')!.options!.map((o) => o.name)).toContain('Contract');
    expect(() => call(s, 'PATCH', `/api/databases/${JOBS_ID}/rows/${first.id}`, { columnId: 'days', value: { kind: 'number', value: 1 }, expected: {} })).toThrow(/calculated/);
    expect(() => call(s, 'PATCH', `/api/databases/${JOBS_ID}/rows/${first.id}`, { columnId: 'status', value: { kind: 'select', value: null }, expected: {} })).toThrow(/can't be empty/);
  });

  it('saves several cells of a row at once (row panel Save, #57)', () => {
    const s = new DemoServer(now);
    const first = (call(s, 'GET', `/api/databases/${JOBS_ID}/rows`).body as RowsResponse).rows[0]!;
    const saved = call(s, 'PATCH', `/api/databases/${JOBS_ID}/rows/${first.id}/cells`, {
      changes: [
        { columnId: 'title', value: { kind: 'text', value: 'Renamed' }, expected: first.cells.title },
        { columnId: 'tags', value: { kind: 'multi_select', value: [{ id: '', name: 'Contract', color: 'default' }] }, expected: first.cells.tags },
      ],
    });
    expect((saved.body as Row).cells.title).toEqual({ kind: 'text', value: 'Renamed' });
    expect((saved.body as Row).cells.tags).toMatchObject({ value: [{ name: 'Contract' }] });
    expect(() => call(s, 'PATCH', `/api/databases/${JOBS_ID}/rows/${first.id}/cells`, { changes: [] })).toThrow(/Nothing to save/);
  });

  it('creates and deletes rows; relations resolve to titles', () => {
    const s = new DemoServer(now);
    const created = call(s, 'POST', `/api/databases/${BILLS_ID}/rows`, { cells: { title: { kind: 'text', value: 'Gym' } } });
    expect(created.status).toBe(201);
    const id = (created.body as Row).id;
    expect(call(s, 'DELETE', `/api/databases/${BILLS_ID}/rows/${id}`).status).toBe(204);
    const rel = call(s, 'GET', `/api/databases/${JOBS_ID}/relations/contacts`).body as { available: boolean; options: { title: string }[] };
    expect(rel.available).toBe(true);
    expect(rel.options.map((o) => o.title)).toContain('Priya Raman');
  });

  it('refuses to connect real Notion databases', () => {
    expect(() => call(new DemoServer(now), 'POST', '/api/databases', { idOrUrl: 'x' })).toThrow(/demo/);
  });

  it('manages views and dashboards, and round-trips export/import', () => {
    const s = new DemoServer(now);
    const v = call(s, 'POST', '/api/views', { databaseId: JOBS_ID, name: 'Mine', type: 'chart' }).body as View;
    const d = call(s, 'POST', '/api/dashboards', { name: 'Mine' }).body as Dashboard;
    call(s, 'PATCH', `/api/dashboards/${d.id}`, { tiles: [{ id: '', viewId: v.id, size: 'full' }] });
    call(s, 'DELETE', `/api/views/${v.id}`);
    expect((call(s, 'GET', `/api/dashboards/${d.id}`).body as Dashboard).tiles).toEqual([]);
    const file = call(s, 'GET', '/api/export').body;
    const fresh = new DemoServer(now);
    expect(call(fresh, 'POST', '/api/import', file).body).toMatchObject({ viewsSkipped: 0, dashboardsCreated: 4 });
  });

  it('has a roadmap timeline whose phases and milestones land on project lanes (#69)', () => {
    const s = new DemoServer(now);
    const view = (call(s, 'GET', '/api/views').body as View[]).find((v) => v.type === 'timeline')!;
    const phases = call(s, 'GET', `/api/databases/${PHASES_ID}/rows`).body as RowsResponse;
    const milestones = call(s, 'GET', `/api/databases/${MILESTONES_ID}/rows`).body as RowsResponse;
    const titles = call(s, 'GET', `/api/databases/${PHASES_ID}/relations/project`).body as { options: { id: string; title: string }[] };
    const config = view.config as TimelineConfig;
    const model = buildTimeline({
      rows: phases.rows,
      columns: phases.database.schema.columns,
      config,
      laneTitles: new Map(titles.options.map((o) => [o.id, o.title])),
      overlays: [{ overlay: config.overlays[0]!, columns: milestones.database.schema.columns, rows: milestones.rows }],
      now,
    });
    expect(model.lanes.map((l) => l.title)).toEqual(['Mobile app', 'Billing rewrite', 'Search', 'Design system']);
    expect(model.lanes[0]!.bars.map((b) => b.color)).toEqual(['#2a78d6', '#2a78d6', '#2a78d6']);
    expect(model.lanes.flatMap((l) => l.markers)).toHaveLength(8);
    expect(model.unplaced).toBe(0);
  });
});

describe('demo break-out chart (#81)', () => {
  it('splits Applied into This week, Last week and 2+ weeks next to the other statuses', () => {
    const s = new DemoServer(now);
    const view = (call(s, 'GET', `/api/views?databaseId=${JOBS_ID}`).body as View[]).find((v) => v.id === 'v-jobs-age')!;
    const { database, rows } = call(s, 'GET', `/api/databases/${JOBS_ID}/rows`).body as RowsResponse;
    const config = view.config as import('@lensiq/shared').ChartConfig;
    const visible = applyQuery(rows, database.schema.columns, config, '2026-11-18').rows;
    const r = chartData(visible, database.schema.columns, config, '2026-11-18');
    if (r.kind !== 'series') throw new Error('expected series');
    const labels = r.data.map((p) => p.label);
    expect(labels.slice(0, 4)).toEqual(['Wishlist', 'Applied · This week', 'Applied · Last week', 'Applied · 2+ weeks']);
    expect(labels).toContain('Interviewing');
    expect(labels.at(-1)).toBe('Total');
  });
});

describe('DemoServer folders (#79)', () => {
  /**
   * The demo's database list.
   * @param s The demo server.
   * @returns Database summaries.
   */
  const dbs = (s: DemoServer) => call(s, 'GET', '/api/databases').body as DatabaseSummary[];

  it('starts with the roadmap databases in a Planning folder', () => {
    const s = new DemoServer(now);
    expect(call(s, 'GET', '/api/folders').body).toMatchObject([{ id: ROADMAP_FOLDER_ID, name: 'Planning' }]);
    expect(dbs(s).filter((d) => d.folderId === ROADMAP_FOLDER_ID).map((d) => d.name)).toEqual(['Roadmap Phases', 'Projects', 'Milestones']);
  });

  it('creates, renames, reorders and deletes folders, moving databases back to the top level', () => {
    const s = new DemoServer(now);
    const money = call(s, 'POST', '/api/folders', { name: ' Money ' });
    expect(money).toMatchObject({ status: 201, body: { name: 'Money', position: 1 } });
    const id = (money.body as Folder).id;
    expect(call(s, 'PATCH', `/api/databases/${BILLS_ID}`, { folderId: id }).body).toMatchObject({ folderId: id });
    call(s, 'PATCH', `/api/folders/${id}`, { name: 'Bills', position: 0 });
    expect((call(s, 'GET', '/api/folders').body as Folder[]).map((f) => f.name)).toEqual(['Bills', 'Planning']);

    expect(call(s, 'DELETE', `/api/folders/${id}`).status).toBe(204);
    expect(dbs(s).find((d) => d.id === BILLS_ID)?.folderId).toBeNull();
    expect(call(s, 'GET', '/api/folders').body).toMatchObject([{ name: 'Planning', position: 0 }]);
  });

  it('refuses empty names, unknown folders and bad folder IDs', () => {
    const s = new DemoServer(now);
    expect(() => call(s, 'POST', '/api/folders', { name: ' ' })).toThrow(/needs a name/);
    expect(() => call(s, 'PATCH', `/api/databases/${JOBS_ID}`, { folderId: 'nope' })).toThrow(/no longer exists/);
    expect(() => call(s, 'PATCH', `/api/databases/${JOBS_ID}`, { folderId: 3 })).toThrow(/folderId/);
    expect(() => call(s, 'DELETE', '/api/folders/nope')).toThrow(/no longer exists/);
  });

  it('exports folders and imports them with new IDs, leaving filed databases alone', () => {
    const s = new DemoServer(now);
    const file = call(s, 'GET', '/api/export').body as ExportFile;
    expect(file.folders).toHaveLength(1);
    expect(file.databaseFolders).toHaveLength(3);
    const result = call(s, 'POST', '/api/import', { ...file, views: [], dashboards: [], databaseFolders: [...file.databaseFolders!, { databaseId: JOBS_ID, folderId: ROADMAP_FOLDER_ID }] }).body as ImportResult;
    expect(result.foldersCreated).toBe(1);
    const folders = call(s, 'GET', '/api/folders').body as Folder[];
    expect(folders).toHaveLength(2);
    expect(dbs(s).find((d) => d.id === PHASES_ID)?.folderId).toBe(ROADMAP_FOLDER_ID); // already filed: unchanged
    expect(dbs(s).find((d) => d.id === JOBS_ID)?.folderId).toBe(folders[1]!.id);
  });
});
