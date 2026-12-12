import { useEffect, useRef } from 'react';
import { useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './api';

/** Databases that already had a full load since the app was opened (Q15). */
const fullySynced = new Set<string>();

/** Call after a database's first load (e.g. right after adding it) so opening it doesn't reload again. */
export function markSynced(id: string): void {
  fullySynced.add(id);
}

/** For tests: forget which databases were synced. */
export function resetSyncMemory(): void {
  fullySynced.clear();
}

export const POLL_MS = 60_000;

/**
 * Rows of one database, kept in sync with Notion: the cache first (instant),
 * one full reload per database per app open, then rows edited in Notion every
 * 60 seconds while something on screen shows this database. Several views or
 * dashboard tiles of the same database share one query.
 */
export function useDatabaseRows(id: string, { paused = false }: { paused?: boolean } = {}) {
  const queryClient = useQueryClient();
  const loaded = useRef(false);

  const rows = useQuery({
    queryKey: ['rows', id],
    queryFn: async () => {
      const data = await api.getRows(id, loaded.current ? 'changes' : 'none');
      loaded.current = true;
      return data;
    },
    refetchInterval: paused ? false : POLL_MS,
  });

  const refresh = useMutation({
    mutationFn: () => api.refresh(id),
    onSuccess: (data) => {
      queryClient.setQueryData(['rows', id], data);
      void queryClient.invalidateQueries({ queryKey: ['databases'] });
      void queryClient.invalidateQueries({ queryKey: ['relations', id] }); // a full sync re-reads related titles
    },
  });

  const { mutate: refreshNow } = refresh;
  useEffect(() => {
    if (rows.isSuccess && !fullySynced.has(id)) {
      fullySynced.add(id);
      refreshNow();
    }
  }, [rows.isSuccess, id, refreshNow]);

  return { rows, refresh };
}

/**
 * Rows of several other databases, read-only (timeline overlays, #69). Shares
 * the `['rows', id]` cache with useDatabaseRows, serves the cache first, does
 * the same one full reload per database per app open (so rows deleted in
 * Notion drop out), then asks for rows edited in Notion every 60 seconds. An
 * ID that isn't a connected database comes back as an error for that entry only.
 */
export function useOtherDatabaseRows(ids: string[]) {
  const queryClient = useQueryClient();
  const results = useQueries({
    queries: ids.map((id) => ({
      queryKey: ['rows', id],
      queryFn: () => api.getRows(id, queryClient.getQueryData(['rows', id]) ? 'changes' : 'none'),
      refetchInterval: POLL_MS,
      retry: false,
    })),
  });

  const loaded = ids.filter((_, i) => results[i]?.isSuccess).join('|');
  useEffect(() => {
    for (const id of loaded ? loaded.split('|') : []) {
      if (fullySynced.has(id)) continue;
      fullySynced.add(id);
      api.refresh(id).then(
        (data) => queryClient.setQueryData(['rows', id], data),
        () => {}, // the cached rows stay; the next app open tries again
      );
    }
  }, [loaded, queryClient]);

  return results;
}
