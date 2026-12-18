import type {
  AddDatabaseRequest,
  ApiError,
  CreateDashboardRequest,
  CreateFolderRequest,
  Folder,
  UpdateDatabaseRequest,
  UpdateFolderRequest,
  CreateRowRequest,
  CreateViewRequest,
  Dashboard,
  ExportFile,
  ImportResult,
  RelationOptionsResponse,
  UpdateDashboardRequest,
  UpdateViewRequest,
  View,
  DatabaseDetail,
  DatabaseSummary,
  Row,
  RowsResponse,
  SyncMode,
  UpdateCellRequest,
  UpdateRowRequest,
} from '@lensiq/shared';

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The parsed JSON error body, when there was one (e.g. a ConflictResponse). */
    readonly body?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}) },
    });
  } catch {
    // A Cloudflare Access sign-in redirect shows up as a network error here.
    throw new ApiRequestError(0, 'Couldn’t reach LensIQ. If your sign-in expired, reload the page.');
  }
  if (!res.ok) {
    let message = `Request failed (${res.status})`;
    let body: unknown;
    try {
      body = await res.json();
      const m = (body as Partial<ApiError>).message;
      if (m) message = m;
    } catch {
      /* not JSON */
    }
    throw new ApiRequestError(res.status, message, body);
  }
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

const db = (id: string) => `/api/databases/${encodeURIComponent(id)}`;

export const api = {
  listDatabases: () => request<DatabaseSummary[]>('/api/databases'),
  addDatabase: (body: AddDatabaseRequest) =>
    request<DatabaseDetail>('/api/databases', { method: 'POST', body: JSON.stringify(body) }),
  getRows: (id: string, sync: SyncMode = 'none') => request<RowsResponse>(`${db(id)}/rows?sync=${sync}`),
  refresh: (id: string) => request<RowsResponse>(`${db(id)}/refresh`, { method: 'POST' }),
  updateCell: (id: string, pageId: string, body: UpdateCellRequest) =>
    request<Row>(`${db(id)}/rows/${encodeURIComponent(pageId)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  updateRow: (id: string, pageId: string, body: UpdateRowRequest) =>
    request<Row>(`${db(id)}/rows/${encodeURIComponent(pageId)}/cells`, { method: 'PATCH', body: JSON.stringify(body) }),
  createRow: (id: string, body: CreateRowRequest) =>
    request<Row>(`${db(id)}/rows`, { method: 'POST', body: JSON.stringify(body) }),
  deleteRow: (id: string, pageId: string) =>
    request<void>(`${db(id)}/rows/${encodeURIComponent(pageId)}`, { method: 'DELETE' }),

  relationOptions: (id: string, columnId: string) =>
    request<RelationOptionsResponse>(`${db(id)}/relations/${encodeURIComponent(columnId)}`),
  /** Link that redirects to a fresh URL for a Notion-hosted file (they expire after about an hour). */
  fileHref: (id: string, pageId: string, columnId: string, index: number) =>
    `${db(id)}/rows/${encodeURIComponent(pageId)}/files/${encodeURIComponent(columnId)}/${index}`,

  listViews: (databaseId?: string) =>
    request<View[]>(databaseId ? `/api/views?databaseId=${encodeURIComponent(databaseId)}` : '/api/views'),
  createView: (body: CreateViewRequest) => request<View>('/api/views', { method: 'POST', body: JSON.stringify(body) }),
  updateView: (id: string, body: UpdateViewRequest) =>
    request<View>(`/api/views/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteView: (id: string) => request<void>(`/api/views/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  listDashboards: () => request<Dashboard[]>('/api/dashboards'),
  getDashboard: (id: string) => request<Dashboard>(`/api/dashboards/${encodeURIComponent(id)}`),
  createDashboard: (body: CreateDashboardRequest) =>
    request<Dashboard>('/api/dashboards', { method: 'POST', body: JSON.stringify(body) }),
  updateDashboard: (id: string, body: UpdateDashboardRequest) =>
    request<Dashboard>(`/api/dashboards/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  deleteDashboard: (id: string) => request<void>(`/api/dashboards/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  /** Sidebar folders in order (#79). */
  listFolders: () => request<Folder[]>('/api/folders'),
  /** Adds a sidebar folder at the end. */
  createFolder: (body: CreateFolderRequest) => request<Folder>('/api/folders', { method: 'POST', body: JSON.stringify(body) }),
  /** Renames a folder or moves it to a new index. */
  updateFolder: (id: string, body: UpdateFolderRequest) =>
    request<Folder>(`/api/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(body) }),
  /** Deletes a folder; its databases move to the top level. */
  deleteFolder: (id: string) => request<void>(`/api/folders/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  /** Puts a database in a sidebar folder, or at the top level with null (#79). */
  moveDatabase: (id: string, body: UpdateDatabaseRequest) =>
    request<DatabaseDetail>(db(id), { method: 'PATCH', body: JSON.stringify(body) }),

  exportAll: () => request<ExportFile>('/api/export'),
  importAll: (file: ExportFile) => request<ImportResult>('/api/import', { method: 'POST', body: JSON.stringify(file) }),
};
