/**
 * The sidebar's Databases section with folders (#79): folders that open and
 * close, hold databases (one level), and can be renamed, reordered and
 * deleted. A database moves into or out of a folder through its ⋯ menu, or
 * on desktop by dragging it onto a folder or onto the Databases heading.
 * Which folders are closed is remembered per browser.
 */
import { useState, type DragEvent, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DatabaseSummary, Folder } from '@lensiq/shared';
import { api } from '../api';
import { Popover, smallButton } from './ui';

/** Drag-and-drop payload type for a database ID. */
const DRAG_TYPE = 'application/x-lensiq-database';
/** localStorage key holding the IDs of closed folders. */
const COLLAPSED_KEY = 'lensiq.closedFolders';

/** A folder with the databases filed in it, in sidebar order. */
export interface FolderGroup {
  folder: Folder;
  databases: DatabaseSummary[];
}

/**
 * Splits databases into their folders and the top level, keeping each list in
 * the order given. A database pointing at a folder that isn't in `folders`
 * (deleted meanwhile) counts as top level.
 * @param databases Connected databases in sidebar order.
 * @param folders Folders in sidebar order.
 * @returns One group per folder (empty folders included) and the top-level databases.
 */
export function groupDatabases(databases: DatabaseSummary[], folders: Folder[]): { groups: FolderGroup[]; loose: DatabaseSummary[] } {
  const known = new Set(folders.map((f) => f.id));
  return {
    groups: folders.map((folder) => ({ folder, databases: databases.filter((d) => d.folderId === folder.id) })),
    loose: databases.filter((d) => !d.folderId || !known.has(d.folderId)),
  };
}

/**
 * Reads the closed-folder IDs saved in this browser.
 * @returns The IDs; empty if nothing is saved or storage is unavailable.
 */
export function readClosedFolders(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/**
 * Closed-folder state, saved to localStorage on every change.
 * @returns The closed IDs and a toggle; writing to localStorage is the side effect.
 */
function useClosedFolders(): [Set<string>, (id: string) => void] {
  const [closed, setClosed] = useState(readClosedFolders);
  const toggle = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
      } catch {
        /* private mode or full storage: keep it for this visit only */
      }
      return next;
    });
  return [closed, toggle];
}

const navHeading = 'hidden px-3 pt-4 pb-1 text-xs font-semibold uppercase tracking-wide text-slate-500 md:block';
const moveButton =
  'hidden min-h-8 min-w-7 shrink-0 items-center justify-center rounded text-xs text-slate-400 hover:bg-slate-200 hover:text-slate-700 disabled:invisible md:group-hover:flex md:group-focus-within:flex dark:hover:bg-slate-700 dark:hover:text-slate-200';
/**
 * ⋯ button classes.
 * @param mode `always` shows it everywhere; `phone` shows it on the phone and on
 *   hover or focus on desktop; `hover` only on hover or focus on desktop.
 * @returns Tailwind classes.
 */
const menuButton = (mode: 'always' | 'phone' | 'hover') =>
  `${mode === 'always' ? 'flex' : mode === 'phone' ? 'flex md:hidden md:group-hover:flex md:group-focus-within:flex' : 'hidden md:group-hover:flex md:group-focus-within:flex'} min-h-11 min-w-9 items-center justify-center rounded px-1 text-slate-500 md:min-h-8 md:min-w-7 hover:bg-slate-200 dark:hover:bg-slate-700`;
const menuItem = `${smallButton} w-full text-left`;

/**
 * Sidebar link style, matching the rest of the sidebar.
 * @param active Whether this is the current page.
 * @returns Tailwind classes.
 */
const navLink = (active: boolean) =>
  `flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-medium whitespace-nowrap ${
    active
      ? 'bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100'
      : 'text-slate-700 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
  }`;

/**
 * Whether a drag carries a LensIQ database (not a file or text).
 * @param e The drag event.
 * @returns True for a database drag.
 */
const isDatabaseDrag = (e: DragEvent) => e.dataTransfer.types.includes(DRAG_TYPE);

/**
 * The Databases section of the sidebar.
 * @param props.databases Connected databases in sidebar order.
 * @param props.activeId The database on screen, if any; its folder stays open.
 * @returns The section's elements, laid out by the parent nav.
 */
export function DatabaseNav({ databases, activeId }: { databases: DatabaseSummary[]; activeId: string | null }) {
  const queryClient = useQueryClient();
  const folders = useQuery({ queryKey: ['folders'], queryFn: api.listFolders });
  const folderList = folders.data ?? [];
  const [closed, toggle] = useClosedFolders();
  const [naming, setNaming] = useState(false);
  const [newName, setNewName] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  /** Refetches folders and databases after a change. */
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['folders'] });
    void queryClient.invalidateQueries({ queryKey: ['databases'] });
  };
  const createFolder = useMutation({
    mutationFn: (name: string) => api.createFolder({ name }),
    onSuccess: () => {
      setNaming(false);
      setNewName('');
    },
    onSettled: refresh,
  });
  const updateFolder = useMutation({
    mutationFn: ({ id, ...body }: { id: string; name?: string; position?: number }) => api.updateFolder(id, body),
    onSettled: refresh,
  });
  const deleteFolder = useMutation({ mutationFn: (id: string) => api.deleteFolder(id), onSettled: refresh });
  const moveDatabase = useMutation({
    mutationFn: ({ id, folderId }: { id: string; folderId: string | null }) => api.moveDatabase(id, { folderId }),
    onSettled: refresh,
  });

  const { groups, loose } = groupDatabases(databases, folderList);

  /**
   * Drop-target handlers for a folder (`folderId`) or the top level (null).
   * @param folderId Where a dropped database goes.
   * @param key Highlight key for this target.
   * @returns Props to spread on the target element.
   */
  const dropProps = (folderId: string | null, key: string) => ({
    onDragOver: (e: DragEvent) => {
      if (!isDatabaseDrag(e)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      if (dropTarget !== key) setDropTarget(key);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null);
    },
    onDrop: (e: DragEvent) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      setDropTarget(null);
      if (!id) return;
      e.preventDefault();
      const db = databases.find((d) => d.id === id);
      if (db && (db.folderId ?? null) !== folderId) moveDatabase.mutate({ id, folderId });
    },
  });

  /**
   * One database link with its ⋯ "move to folder" menu (when folders exist).
   * @param db The database.
   * @param inFolder Whether it is shown inside a folder (indented on desktop).
   * @returns The link row.
   */
  const databaseLink = (db: DatabaseSummary, inFolder: boolean): ReactNode => {
    const active = db.id === activeId;
    return (
      <div key={db.id} className="group flex shrink-0 items-center">
        <a
          href={`#/db/${encodeURIComponent(db.id)}`}
          draggable
          onDragStart={(e) => {
            e.dataTransfer.setData(DRAG_TYPE, db.id);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragEnd={() => setDropTarget(null)}
          aria-current={active ? 'page' : undefined}
          className={`${navLink(active)} md:min-w-0 md:flex-1 ${inFolder ? 'md:pl-8' : ''}`}
        >
          <span className="truncate">{db.name}</span>
        </a>
        {folderList.length > 0 && (
          <Popover label="⋯" buttonLabel={`Move ${db.name} to a folder`} buttonClassName={menuButton(active ? 'always' : 'hover')} align="left">
            {(close) => (
              <div className="flex flex-col" aria-label={`Move ${db.name}`}>
                <p className="px-2 pb-1 text-xs font-semibold text-slate-500">Move to folder</p>
                {folderList.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={menuItem}
                    disabled={db.folderId === f.id}
                    aria-current={db.folderId === f.id ? 'true' : undefined}
                    onClick={() => (close(), moveDatabase.mutate({ id: db.id, folderId: f.id }))}
                  >
                    {db.folderId === f.id ? `✓ ${f.name}` : f.name}
                  </button>
                ))}
                {db.folderId && (
                  <button type="button" className={menuItem} onClick={() => (close(), moveDatabase.mutate({ id: db.id, folderId: null }))}>
                    No folder
                  </button>
                )}
              </div>
            )}
          </Popover>
        )}
      </div>
    );
  };

  /** Saves the inline rename, if the name changed. */
  const commitRename = (f: Folder) => {
    setRenaming(null);
    const n = renameText.trim();
    if (n && n !== f.name) updateFolder.mutate({ id: f.id, name: n });
  };

  const highlight = 'md:rounded-lg md:bg-sky-50 md:ring-2 md:ring-sky-300 dark:md:bg-sky-950';

  return (
    <>
      <div {...dropProps(null, 'top')} className={`contents md:flex md:flex-col md:gap-1 ${dropTarget === 'top' ? highlight : ''}`}>
        <p className={navHeading}>Databases</p>
      </div>
      {groups.map(({ folder, databases: inside }, i) => {
        const open = !closed.has(folder.id) || inside.some((d) => d.id === activeId);
        return (
          <div
            key={folder.id}
            role="group"
            aria-label={`Folder ${folder.name}`}
            {...dropProps(folder.id, folder.id)}
            className={`flex shrink-0 items-center rounded-lg bg-slate-100 md:flex-col md:items-stretch md:gap-1 dark:bg-slate-800/60 ${dropTarget === folder.id ? highlight : 'md:bg-transparent md:dark:bg-transparent'}`}
          >
            <div className="group flex shrink-0 items-center">
              {renaming === folder.id ? (
                <input
                  aria-label="Folder name"
                  autoFocus
                  className="min-h-9 w-40 rounded-md border border-slate-300 bg-white px-2 text-sm dark:border-slate-600 dark:bg-slate-900"
                  value={renameText}
                  onChange={(e) => setRenameText(e.target.value)}
                  onBlur={() => commitRename(folder)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitRename(folder);
                    if (e.key === 'Escape') setRenaming(null);
                  }}
                />
              ) : (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-label={`${folder.name} folder, ${inside.length} ${inside.length === 1 ? 'database' : 'databases'}`}
                  onClick={() => toggle(folder.id)}
                  className={`${navLink(false)} gap-1.5 md:min-w-0 md:flex-1`}
                >
                  <span aria-hidden className="w-3 text-xs text-slate-400">
                    {open ? '▾' : '▸'}
                  </span>
                  <span className="truncate">{folder.name}</span>
                </button>
              )}
              <button
                type="button"
                aria-label={`Move folder ${folder.name} up`}
                className={moveButton}
                disabled={i === 0}
                onClick={() => updateFolder.mutate({ id: folder.id, position: i - 1 })}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={`Move folder ${folder.name} down`}
                className={moveButton}
                disabled={i === groups.length - 1}
                onClick={() => updateFolder.mutate({ id: folder.id, position: i + 1 })}
              >
                ↓
              </button>
              <Popover label="⋯" buttonLabel={`Folder ${folder.name} actions`} buttonClassName={menuButton('phone')} align="left">
                {(close) => (
                  <div className="flex flex-col" aria-label={`Folder ${folder.name}`}>
                    <button
                      type="button"
                      className={menuItem}
                      onClick={() => {
                        close();
                        setRenaming(folder.id);
                        setRenameText(folder.name);
                      }}
                    >
                      Rename
                    </button>
                    {i > 0 && (
                      <button type="button" className={menuItem} onClick={() => (close(), updateFolder.mutate({ id: folder.id, position: i - 1 }))}>
                        Move up
                      </button>
                    )}
                    {i < groups.length - 1 && (
                      <button type="button" className={menuItem} onClick={() => (close(), updateFolder.mutate({ id: folder.id, position: i + 1 }))}>
                        Move down
                      </button>
                    )}
                    <button
                      type="button"
                      className={`${menuItem} text-red-700 dark:text-red-400`}
                      onClick={() => {
                        close();
                        const note = inside.length ? ' Its databases move back to the top level; nothing is disconnected.' : '';
                        if (window.confirm(`Delete the folder “${folder.name}”?${note}`)) deleteFolder.mutate(folder.id);
                      }}
                    >
                      Delete folder
                    </button>
                  </div>
                )}
              </Popover>
            </div>
            {open && inside.map((db) => databaseLink(db, true))}
            {open && inside.length === 0 && <p className="hidden px-3 pl-8 text-xs text-slate-400 md:block">Empty</p>}
          </div>
        );
      })}
      <div {...dropProps(null, 'top')} className={`contents md:flex md:flex-col md:gap-1 ${dropTarget === 'top' && loose.length ? highlight : ''}`}>
        {loose.map((db) => databaseLink(db, false))}
      </div>
      {naming ? (
        <form
          className="flex shrink-0 items-center gap-1 px-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (newName.trim()) createFolder.mutate(newName.trim());
          }}
        >
          <input
            aria-label="New folder name"
            autoFocus
            placeholder="Folder name"
            className="min-h-9 w-40 rounded-md border border-slate-300 bg-white px-2 text-sm dark:border-slate-600 dark:bg-slate-900"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
          />
          <button type="submit" className="min-h-9 rounded-md bg-sky-600 px-2 text-sm font-medium text-white">
            Create
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setNaming(true)} className={navLink(false)}>
          + New folder
        </button>
      )}
      {createFolder.isError && (
        <p role="alert" className="px-3 text-xs text-red-700 dark:text-red-400">
          {createFolder.error.message}
        </p>
      )}
    </>
  );
}
