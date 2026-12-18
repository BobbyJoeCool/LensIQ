/** Sidebar folders for databases (#79): the folder routes, moving databases, migration, export and import. */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { DatabaseSummary, ExportFile, Folder } from '@lensiq/shared';
import { buildServer } from '../src/server.js';
import { MIGRATIONS, Store } from '../src/store.js';
import { ERAS_DB_ID, ERAS_DS_ID, FixtureNotionSource, JOB_SEARCH_DB_ID, JOB_SEARCH_DS_ID } from './fixtures/fixtureSource.js';

let app: FastifyInstance;

/**
 * Builds a server on an in-memory store with the Job Search and Eras fixtures connected.
 * @returns The server.
 */
async function serverWithDatabases(): Promise<FastifyInstance> {
  const server = buildServer({ store: new Store(':memory:'), notion: new FixtureNotionSource(), access: null });
  await server.inject({ method: 'POST', url: '/api/databases', payload: { idOrUrl: JOB_SEARCH_DB_ID } });
  await server.inject({ method: 'POST', url: '/api/databases', payload: { idOrUrl: ERAS_DB_ID } });
  return server;
}

beforeEach(async () => {
  app = await serverWithDatabases();
});
afterEach(async () => app.close());

/**
 * Creates a folder through the API.
 * @param name Folder name.
 * @param server Server to call (defaults to the shared one).
 * @returns The created folder.
 */
const createFolder = async (name: string, server = app) => (await server.inject({ method: 'POST', url: '/api/folders', payload: { name } })).json<Folder>();
/**
 * Lists folders.
 * @returns Folders in sidebar order.
 */
const listFolders = async () => (await app.inject({ method: 'GET', url: '/api/folders' })).json<Folder[]>();
/**
 * Lists connected databases.
 * @param server Server to call (defaults to the shared one).
 * @returns Database summaries.
 */
const listDatabases = async (server = app) => (await server.inject({ method: 'GET', url: '/api/databases' })).json<DatabaseSummary[]>();
/**
 * Moves a database through `PATCH /api/databases/:id`.
 * @param id Data source ID.
 * @param folderId Target folder, or null for the top level.
 * @returns The raw response.
 */
const moveDatabase = (id: string, folderId: unknown) => app.inject({ method: 'PATCH', url: `/api/databases/${id}`, payload: { folderId } });

describe('folders (#79)', () => {
  it('creates folders in order, renames and reorders them', async () => {
    const a = await createFolder('  Money ');
    const b = await createFolder('NFL');
    expect(a).toMatchObject({ name: 'Money', position: 0 });
    expect(b.position).toBe(1);

    const renamed = await app.inject({ method: 'PATCH', url: `/api/folders/${a.id}`, payload: { name: 'Bills' } });
    expect(renamed.json<Folder>().name).toBe('Bills');
    await app.inject({ method: 'PATCH', url: `/api/folders/${b.id}`, payload: { position: 0 } });
    expect((await listFolders()).map((f) => [f.name, f.position])).toEqual([['NFL', 0], ['Bills', 1]]);
  });

  it('rejects empty or long names and unknown folders', async () => {
    expect((await app.inject({ method: 'POST', url: '/api/folders', payload: { name: '  ' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/folders', payload: { name: 'x'.repeat(101) } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/folders', payload: {} })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: '/api/folders/nope', payload: { name: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'DELETE', url: '/api/folders/nope' })).statusCode).toBe(404);
  });

  it('new databases start at the top level, and can move into and out of a folder', async () => {
    expect((await listDatabases()).every((d) => d.folderId === null)).toBe(true);
    const nfl = await createFolder('NFL');
    const moved = await moveDatabase(ERAS_DS_ID, nfl.id);
    expect(moved.statusCode).toBe(200);
    expect(moved.json()).toMatchObject({ id: ERAS_DS_ID, folderId: nfl.id });
    expect((await listDatabases()).find((d) => d.id === ERAS_DS_ID)?.folderId).toBe(nfl.id);

    await moveDatabase(ERAS_DS_ID, null);
    expect((await listDatabases()).find((d) => d.id === ERAS_DS_ID)?.folderId).toBeNull();
  });

  it('refuses moves to unknown folders or of unknown databases, and bad bodies', async () => {
    expect((await moveDatabase(ERAS_DS_ID, 'nope')).statusCode).toBe(404);
    const f = await createFolder('F');
    expect((await moveDatabase('not-connected', f.id)).statusCode).toBe(404);
    expect((await moveDatabase(ERAS_DS_ID, { id: 1 })).statusCode).toBe(400);
    expect((await app.inject({ method: 'PATCH', url: `/api/databases/${ERAS_DS_ID}`, payload: {} })).statusCode).toBe(400);
  });

  it('deleting a folder moves its databases back to the top level and renumbers the rest', async () => {
    const a = await createFolder('A');
    const b = await createFolder('B');
    await moveDatabase(ERAS_DS_ID, a.id);
    await moveDatabase(JOB_SEARCH_DS_ID, a.id);
    expect((await app.inject({ method: 'DELETE', url: `/api/folders/${a.id}` })).statusCode).toBe(204);
    const dbs = await listDatabases();
    expect(dbs).toHaveLength(2); // nothing disconnected
    expect(dbs.every((d) => d.folderId === null)).toBe(true);
    expect(await listFolders()).toMatchObject([{ id: b.id, position: 0 }]);
  });

  it('keeps connected databases when an older database is upgraded', () => {
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lensiq-')), 'old.db');
    const old = new Database(file);
    for (const m of MIGRATIONS.slice(0, 6)) old.exec(m);
    old.pragma('user_version = 6');
    old.prepare(`INSERT INTO databases (id, database_id, name, schema, created_at) VALUES ('ds', 'db', 'Old', '{"columns":[]}', '2026-01-01')`).run();
    old.close();

    const store = new Store(file);
    expect(store.listDatabases()).toMatchObject([{ id: 'ds', name: 'Old', folderId: null }]);
    store.close();
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
  });
});

describe('folders in export and import (#79)', () => {
  it('round-trips folders and which databases are in them', async () => {
    const nfl = await createFolder('NFL');
    await createFolder('Empty');
    await moveDatabase(ERAS_DS_ID, nfl.id);
    const file = (await app.inject({ method: 'GET', url: '/api/export' })).json<ExportFile>();
    expect(file.folders?.map((f) => f.name)).toEqual(['NFL', 'Empty']);
    expect(file.databaseFolders).toEqual([{ databaseId: ERAS_DS_ID, folderId: nfl.id }]);

    const app2 = await serverWithDatabases();
    const res = await app2.inject({ method: 'POST', url: '/api/import', payload: file });
    expect(res.json()).toMatchObject({ foldersCreated: 2 });
    const folders2 = (await app2.inject({ method: 'GET', url: '/api/folders' })).json<Folder[]>();
    expect(folders2.map((f) => f.name)).toEqual(['NFL', 'Empty']);
    expect(folders2[0]!.id).not.toBe(nfl.id); // new IDs
    expect((await listDatabases(app2)).find((d) => d.id === ERAS_DS_ID)?.folderId).toBe(folders2[0]!.id);
    await app2.close();
  });

  it('leaves databases that are already in a folder where they are, and skips unknown databases', async () => {
    const mine = await createFolder('Mine');
    await moveDatabase(ERAS_DS_ID, mine.id);
    const file: ExportFile = {
      app: 'lensiq',
      version: 1,
      exportedAt: '',
      views: [],
      dashboards: [],
      folders: [{ id: 'f1', name: 'Imported', position: 0, createdAt: '', updatedAt: '' }],
      databaseFolders: [
        { databaseId: ERAS_DS_ID, folderId: 'f1' },
        { databaseId: JOB_SEARCH_DS_ID, folderId: 'f1' },
        { databaseId: 'not-connected', folderId: 'f1' },
      ],
    };
    const res = await app.inject({ method: 'POST', url: '/api/import', payload: file });
    expect(res.json()).toEqual({ viewsCreated: 0, dashboardsCreated: 0, viewsSkipped: 0, foldersCreated: 1 });
    const imported = (await listFolders()).find((f) => f.name === 'Imported')!;
    const dbs = await listDatabases();
    expect(dbs.find((d) => d.id === ERAS_DS_ID)?.folderId).toBe(mine.id);
    expect(dbs.find((d) => d.id === JOB_SEARCH_DS_ID)?.folderId).toBe(imported.id);
  });

  it('imports exports from before folders', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/import', payload: { app: 'lensiq', version: 1, views: [], dashboards: [] } });
    expect(res.json()).toEqual({ viewsCreated: 0, dashboardsCreated: 0, viewsSkipped: 0, foldersCreated: 0 });
  });
});
