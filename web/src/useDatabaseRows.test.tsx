import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import type { RowsResponse } from '@lensiq/shared';
import { markSynced, resetSyncMemory, useOtherDatabaseRows } from './useDatabaseRows';

const rowsOf = (id: string, rowIds: string[]): RowsResponse =>
  ({
    database: { id, databaseId: id, name: id, lastSyncedAt: new Date().toISOString(), rowCount: rowIds.length },
    columns: [{ id: 'title', name: 'Name', type: 'title' }],
    rows: rowIds.map((r) => ({ id: r, url: '', lastEditedTime: '', cells: { title: { kind: 'text', value: r } } })),
  }) as unknown as RowsResponse;

let calls: { url: string; method: string }[];

beforeEach(() => {
  calls = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? 'GET' });
      // The cache still holds a game deleted in Notion; a full sync drops it.
      if (url.startsWith('/api/databases/games/rows?')) return new Response(JSON.stringify(rowsOf('games', ['g1', 'deleted'])));
      if (url === '/api/databases/games/refresh') return new Response(JSON.stringify(rowsOf('games', ['g1'])));
      return new Response(JSON.stringify({ error: 'not_found', message: 'Not found.' }), { status: 404 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  resetSyncMemory();
});

function renderOverlays(ids: string[]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return renderHook(() => useOtherDatabaseRows(ids), { wrapper });
}

describe('useOtherDatabaseRows (#69)', () => {
  it('does one full sync per app open, so rows deleted in Notion drop out', async () => {
    const { result } = renderOverlays(['games']);
    await waitFor(() => expect(result.current[0]?.data?.rows.map((r) => r.id)).toEqual(['g1']));
    expect(calls.filter((c) => c.url === '/api/databases/games/refresh' && c.method === 'POST')).toHaveLength(1);
  });

  it('skips the full sync for a database already synced this session', async () => {
    markSynced('games');
    const { result } = renderOverlays(['games']);
    await waitFor(() => expect(result.current[0]?.isSuccess).toBe(true));
    expect(result.current[0]?.data?.rows.map((r) => r.id)).toEqual(['g1', 'deleted']);
    expect(calls.some((c) => c.url.endsWith('/refresh'))).toBe(false);
  });

  it('does not sync a database that is not connected', async () => {
    const { result } = renderOverlays(['missing']);
    await waitFor(() => expect(result.current[0]?.isError).toBe(true));
    expect(calls.some((c) => c.url.endsWith('/refresh'))).toBe(false);
  });
});
