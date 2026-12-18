/** Sidebar folders (#79): grouping, opening and closing, moving databases, and folder actions. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { DatabaseSummary, Folder } from '@lensiq/shared';
import { DatabaseNav, groupDatabases, readClosedFolders } from './DatabaseNav';

/**
 * A database summary for tests.
 * @param id Data source ID (also used as the name).
 * @param folderId Its folder, or null.
 * @returns The summary.
 */
const dbOf = (id: string, folderId: string | null = null): DatabaseSummary => ({ id, databaseId: id, name: id, lastSyncedAt: null, rowCount: 0, folderId });
/**
 * A folder for tests.
 * @param id Folder ID.
 * @param name Folder name.
 * @param position Sidebar order.
 * @returns The folder.
 */
const folderOf = (id: string, name: string, position: number): Folder => ({ id, name, position, createdAt: '', updatedAt: '' });

const FOLDERS = [folderOf('f1', 'NFL', 0), folderOf('f2', 'Money', 1)];
const DATABASES = [dbOf('Eras', 'f1'), dbOf('Games', 'f1'), dbOf('Bills', 'f2'), dbOf('Jobs')];

describe('groupDatabases', () => {
  it('puts databases in their folders in order, keeps empty folders, and treats unknown folders as top level', () => {
    const { groups, loose } = groupDatabases([...DATABASES, dbOf('Orphan', 'gone')], [...FOLDERS, folderOf('f3', 'Empty', 2)]);
    expect(groups.map((g) => [g.folder.name, g.databases.map((d) => d.id)])).toEqual([
      ['NFL', ['Eras', 'Games']],
      ['Money', ['Bills']],
      ['Empty', []],
    ]);
    expect(loose.map((d) => d.id)).toEqual(['Jobs', 'Orphan']);
  });
});

describe('readClosedFolders', () => {
  afterEach(() => localStorage.clear());
  it('reads saved IDs and ignores missing or broken values', () => {
    expect(readClosedFolders().size).toBe(0);
    localStorage.setItem('lensiq.closedFolders', '["f1", 3]');
    expect([...readClosedFolders()]).toEqual(['f1']);
    localStorage.setItem('lensiq.closedFolders', '{not json');
    expect(readClosedFolders().size).toBe(0);
  });
});

describe('DatabaseNav', () => {
  let calls: { method: string; url: string; body: unknown }[];

  beforeEach(() => {
    calls = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : undefined });
        if (method === 'GET' && url === '/api/folders') return new Response(JSON.stringify(FOLDERS), { status: 200 });
        if (method === 'DELETE') return new Response(null, { status: 204 });
        return new Response(JSON.stringify({}), { status: 200 });
      }),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  /**
   * Renders the section with fresh query state.
   * @param activeId The database on screen.
   * @returns The render result.
   */
  function renderNav(activeId: string | null = null) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <nav>
          <DatabaseNav databases={DATABASES} activeId={activeId} />
        </nav>
      </QueryClientProvider>,
    );
  }

  it('shows folders with their databases, then top-level databases', async () => {
    renderNav();
    const nfl = await screen.findByRole('group', { name: 'Folder NFL' });
    expect(within(nfl).getAllByRole('link').map((a) => a.textContent)).toEqual(['Eras', 'Games']);
    expect(screen.getByRole('link', { name: 'Jobs' })).toBeInTheDocument();
  });

  it('closes and opens a folder, and remembers it in this browser', async () => {
    const { unmount } = renderNav();
    const toggle = await screen.findByRole('button', { name: /^NFL folder/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('link', { name: 'Eras' })).not.toBeInTheDocument();
    unmount();

    renderNav();
    expect(await screen.findByRole('button', { name: /^NFL folder/ })).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the folder of the open database open even when it was closed', async () => {
    localStorage.setItem('lensiq.closedFolders', '["f1"]');
    renderNav('Games');
    expect(await screen.findByRole('link', { name: 'Games' })).toHaveAttribute('aria-current', 'page');
  });

  it('moves a database into a folder and out again from its menu', async () => {
    renderNav('Jobs');
    fireEvent.click(await screen.findByRole('button', { name: 'Move Jobs to a folder' }));
    fireEvent.click(screen.getByRole('button', { name: 'Money' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: '/api/databases/Jobs', body: { folderId: 'f2' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Move Eras to a folder' }));
    expect(screen.getByRole('button', { name: '✓ NFL' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'No folder' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: '/api/databases/Eras', body: { folderId: null } }));
  });

  it('moves a database by dragging it onto a folder', async () => {
    renderNav();
    const money = await screen.findByRole('group', { name: 'Folder Money' });
    const jobs = screen.getByRole('link', { name: 'Jobs' });
    const data = new Map<string, string>();
    const dataTransfer = {
      setData: (t: string, v: string) => data.set(t, v),
      getData: (t: string) => data.get(t) ?? '',
      get types() {
        return [...data.keys()];
      },
      effectAllowed: '',
      dropEffect: '',
    };
    fireEvent.dragStart(jobs, { dataTransfer });

    fireEvent.dragOver(money, { dataTransfer });
    fireEvent.drop(money, { dataTransfer });
    await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: '/api/databases/Jobs', body: { folderId: 'f2' } }));
  });

  it('creates, renames, reorders and deletes folders', async () => {
    renderNav();
    fireEvent.click(await screen.findByRole('button', { name: '+ New folder' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'New folder name' }), { target: { value: ' Work ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'POST', url: '/api/folders', body: { name: 'Work' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Folder NFL actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    const input = screen.getByRole('textbox', { name: 'Folder name' });
    fireEvent.change(input, { target: { value: 'Football' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: '/api/folders/f1', body: { name: 'Football' } }));

    fireEvent.click(screen.getByRole('button', { name: 'Move folder Money up' }));
    await waitFor(() => expect(calls).toContainEqual({ method: 'PATCH', url: '/api/folders/f2', body: { position: 0 } }));

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Folder Money actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    expect(confirm.mock.calls[0]![0]).toMatch(/move back to the top level/);
    await waitFor(() => expect(calls).toContainEqual({ method: 'DELETE', url: '/api/folders/f2', body: undefined }));
  });

  it('does not delete a folder when the confirm is cancelled', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderNav();
    fireEvent.click(await screen.findByRole('button', { name: 'Folder NFL actions' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));
    expect(calls.some((c) => c.method === 'DELETE')).toBe(false);
  });
});
