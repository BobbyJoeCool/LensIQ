/** The import summary sentence on the Settings page (#38, #79). */
import { describe, expect, it } from 'vitest';
import { importSummary } from './SettingsPage';

describe('importSummary', () => {
  it('lists views and dashboards, and folders only when some were added', () => {
    expect(importSummary({ viewsCreated: 1, dashboardsCreated: 0, viewsSkipped: 0, foldersCreated: 0 })).toBe('Imported 1 view and 0 dashboards.');
    expect(importSummary({ viewsCreated: 2, dashboardsCreated: 1, viewsSkipped: 0, foldersCreated: 1 })).toBe('Imported 2 views, 1 dashboard and 1 folder.');
  });

  it('says how many views were skipped', () => {
    expect(importSummary({ viewsCreated: 0, dashboardsCreated: 0, viewsSkipped: 3, foldersCreated: 2 })).toBe(
      'Imported 0 views, 0 dashboards and 2 folders; skipped 3 for databases that aren’t connected.',
    );
  });
});
