/**
 * Sidebar folders for connected databases (#79): storage and `/api/folders`
 * routes, plus `PATCH /api/databases/:id` to move a database into or out of a
 * folder. Folders live only in LensIQ's SQLite database, never in Notion, and
 * hold databases only (one level).
 */
import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { FastifyInstance } from 'fastify';
import type { CreateFolderRequest, Folder, UpdateDatabaseRequest, UpdateFolderRequest } from '@lensiq/shared';
import { AppError } from './errors.js';
import type { Store } from './store.js';
import { cleanName } from './views.js';

interface FolderRecord {
  id: string;
  name: string;
  position: number;
  created_at: string;
  updated_at: string;
}

/**
 * Maps a `folders` table row to the API shape.
 * @param r The stored row.
 * @returns The folder as the API sends it.
 */
const toFolder = (r: FolderRecord): Folder => ({
  id: r.id,
  name: r.name,
  position: r.position,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Reads and writes the `folders` table. */
export class FolderRepo {
  /** @param db The open SQLite database (from `Store.db`). */
  constructor(private readonly db: Database.Database) {}

  /**
   * Every folder in sidebar order.
   * @returns Folders sorted by position, then creation time.
   */
  list(): Folder[] {
    return (this.db.prepare(`SELECT * FROM folders ORDER BY position, created_at`).all() as FolderRecord[]).map(toFolder);
  }

  /**
   * One folder.
   * @param id Folder ID.
   * @returns The folder.
   * @throws AppError 404 `folder_not_found` when there is no such folder.
   */
  get(id: string): Folder {
    const r = this.db.prepare(`SELECT * FROM folders WHERE id = ?`).get(id) as FolderRecord | undefined;
    if (!r) throw new AppError(404, 'folder_not_found', 'That folder no longer exists.');
    return toFolder(r);
  }

  /**
   * Adds a folder after the existing ones. Writes one row.
   * @param name Folder name, 1 to 100 characters after trimming.
   * @returns The new folder.
   * @throws AppError 400 `bad_name` for an empty or too long name.
   */
  create(name: string): Folder {
    const id = randomUUID();
    const now = new Date().toISOString();
    const max = this.db.prepare(`SELECT MAX(position) AS m FROM folders`).get() as { m: number | null };
    this.db
      .prepare(`INSERT INTO folders (id, name, position, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`)
      .run(id, cleanName(name, 'folder'), (max.m ?? -1) + 1, now, now);
    return this.get(id);
  }

  /**
   * Renames a folder and/or moves it to a new index among the folders,
   * renumbering the others. Writes in one transaction.
   * @param id Folder ID.
   * @param patch The new name and/or position.
   * @returns The updated folder.
   * @throws AppError 404 for an unknown folder, 400 for a bad name.
   */
  update(id: string, patch: UpdateFolderRequest): Folder {
    const folder = this.get(id);
    const name = patch.name !== undefined ? cleanName(patch.name, 'folder') : folder.name;
    this.db.transaction(() => {
      if (patch.position !== undefined && patch.position !== folder.position) this.move(folder, patch.position);
      this.db.prepare(`UPDATE folders SET name = ?, updated_at = ? WHERE id = ?`).run(name, new Date().toISOString(), id);
    })();
    return this.get(id);
  }

  /**
   * Moves a folder to a new index (clamped to the list) and renumbers every folder 0..n-1.
   * @param folder The folder to move.
   * @param to The wanted index.
   */
  private move(folder: Folder, to: number): void {
    const others = this.list().filter((f) => f.id !== folder.id);
    const index = Math.max(0, Math.min(Math.trunc(to), others.length));
    others.splice(index, 0, folder);
    const set = this.db.prepare(`UPDATE folders SET position = ? WHERE id = ?`);
    others.forEach((f, i) => set.run(i, f.id));
  }

  /**
   * Deletes a folder. Its databases go back to the top level (the foreign key
   * sets their `folder_id` to null); nothing is disconnected. The remaining
   * folders are renumbered.
   * @param id Folder ID.
   * @throws AppError 404 when there is no such folder.
   */
  delete(id: string): void {
    this.get(id);
    this.db.transaction(() => {
      this.db.prepare(`DELETE FROM folders WHERE id = ?`).run(id);
      const set = this.db.prepare(`UPDATE folders SET position = ? WHERE id = ?`);
      this.list().forEach((f, i) => set.run(i, f.id));
    })();
  }
}

type IdParams = { Params: { id: string } };

/**
 * Registers the folder routes and `PATCH /api/databases/:id`.
 * @param app The Fastify server.
 * @param store The SQLite store; the repo is built per request from `store.db`
 *   so E2E resets that swap the database keep working.
 */
export function registerFolderRoutes(app: FastifyInstance, store: Store): void {
  const folders = () => new FolderRepo(store.db);
  const nameBody = { type: 'object', properties: { name: { type: 'string' }, position: { type: 'integer', minimum: 0 } } };

  app.get('/api/folders', async () => folders().list());

  app.post<{ Body: CreateFolderRequest }>(
    '/api/folders',
    { schema: { body: { ...nameBody, required: ['name'] } } },
    async (req, reply) => reply.code(201).send(folders().create(req.body.name)),
  );

  app.patch<IdParams & { Body: UpdateFolderRequest }>('/api/folders/:id', { schema: { body: nameBody } }, async (req) =>
    folders().update(req.params.id, req.body),
  );

  app.delete<IdParams>('/api/folders/:id', async (req, reply) => {
    folders().delete(req.params.id);
    return reply.code(204).send();
  });

  /** Moves a database into a folder, or to the top level with `folderId: null`. */
  app.patch<IdParams & { Body: UpdateDatabaseRequest }>(
    '/api/databases/:id',
    {
      schema: {
        body: {
          type: 'object',
          required: ['folderId'],
          properties: { folderId: { anyOf: [{ type: 'string', minLength: 1 }, { type: 'null' }] } },
        },
      },
    },
    async (req) => {
      if (!store.getDatabase(req.params.id)) throw new AppError(404, 'not_found', 'No connected database with that ID.');
      if (req.body.folderId !== null) folders().get(req.body.folderId);
      store.setDatabaseFolder(req.params.id, req.body.folderId);
      return store.getDatabase(req.params.id);
    },
  );
}
