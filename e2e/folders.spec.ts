/** Sidebar folders for databases (#79): create, move in and out (menu and drag), open/close, rename, reorder, delete. */
import { expect, test, type Page } from '@playwright/test';

const JOB_SEARCH_DB_ID = '1f2e3d4c5b6a47988796a5b4c3d2e1f0';
const ERAS_DB_ID = '2e2e2e2e2e2e4e2e8e2e2e2e2e2e2e2e';

test.beforeEach(async ({ request }) => {
  await request.post('/__e2e/reset');
  for (const idOrUrl of [JOB_SEARCH_DB_ID, ERAS_DB_ID]) {
    expect((await request.post('/api/databases', { data: { idOrUrl } })).ok()).toBe(true);
  }
});

/**
 * The main sidebar.
 * @param page The page.
 * @returns A locator for the nav.
 */
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Main' });

/**
 * Creates a folder from the sidebar.
 * @param page The page.
 * @param name Folder name.
 */
async function createFolder(page: Page, name: string) {
  await sidebar(page).getByRole('button', { name: '+ New folder' }).click();
  await page.getByRole('textbox', { name: 'New folder name' }).fill(name);
  await page.getByRole('button', { name: 'Create' }).click();
  await expect(sidebar(page).getByRole('button', { name: new RegExp(`^${name} folder`) })).toBeVisible();
}

/**
 * Opens a database's page from the sidebar and moves it with its ⋯ menu.
 * @param page The page.
 * @param database Database name.
 * @param target Folder name, or `No folder`.
 */
async function moveWithMenu(page: Page, database: string, target: string) {
  await sidebar(page).getByRole('link', { name: database }).click();
  await expect(page.getByRole('heading', { name: database })).toBeVisible();
  await sidebar(page).getByRole('button', { name: `Move ${database} to a folder` }).click();
  await page.getByRole('button', { name: target, exact: true }).click();
}

test('desktop: make a folder, move databases in by menu and by drag, close it, rename, reorder and delete it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'drag and hover controls are desktop-only; the phone has its own test');
  await page.goto('/#/settings');
  await createFolder(page, 'NFL');
  await moveWithMenu(page, 'Eras', 'NFL');
  const nfl = sidebar(page).getByRole('group', { name: 'Folder NFL' });
  await expect(nfl.getByRole('link', { name: 'Eras' })).toBeVisible();

  // Drag Job Search Tracker onto the folder.
  await sidebar(page).getByRole('link', { name: 'Job Search Tracker' }).dragTo(nfl.getByRole('button', { name: /^NFL folder/ }));
  await expect(nfl.getByRole('link', { name: 'Job Search Tracker' })).toBeVisible();

  // Closing it hides its databases unless one of them is open; it stays closed after a reload.
  await page.goto('/#/settings');
  await nfl.getByRole('button', { name: /^NFL folder/ }).click();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeHidden();
  await page.reload();
  await expect(sidebar(page).getByRole('button', { name: /^NFL folder/ })).toHaveAttribute('aria-expanded', 'false');
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeHidden();
  await nfl.getByRole('button', { name: /^NFL folder/ }).click();

  // Drag a database back out onto the Databases heading.
  await nfl.getByRole('link', { name: 'Job Search Tracker' }).dragTo(sidebar(page).getByText('Databases', { exact: true }));
  await expect(nfl.getByRole('link', { name: 'Job Search Tracker' })).toBeHidden();
  await expect(sidebar(page).getByRole('link', { name: 'Job Search Tracker' })).toBeVisible();

  // Rename, and reorder with a second folder.
  await nfl.getByRole('button', { name: /^NFL folder/ }).hover();
  await nfl.getByRole('button', { name: 'Folder NFL actions' }).click();
  await page.getByRole('button', { name: 'Rename' }).click();
  await page.getByRole('textbox', { name: 'Folder name' }).fill('Football');
  await page.keyboard.press('Enter');
  await expect(sidebar(page).getByRole('button', { name: /^Football folder/ })).toBeVisible();
  await createFolder(page, 'Money');
  const toggles = sidebar(page).getByRole('button', { name: / folder, \d+ databases?$/ });
  await expect(toggles).toHaveText(['Football', 'Money'].map((n) => new RegExp(n)));
  await sidebar(page).getByRole('button', { name: /^Money folder/ }).hover();
  await sidebar(page).getByRole('button', { name: 'Move folder Money up' }).click();
  await expect(toggles).toHaveText(['Money', 'Football'].map((n) => new RegExp(n)));

  // Deleting a folder keeps its databases, back at the top level.
  page.once('dialog', (d) => void d.accept());
  const football = sidebar(page).getByRole('group', { name: 'Folder Football' });
  await football.getByRole('button', { name: /^Football folder/ }).hover();
  await football.getByRole('button', { name: 'Folder Football actions' }).click();
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect(sidebar(page).getByRole('button', { name: /^Football folder/ })).toBeHidden();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeVisible();
  await page.reload();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeVisible();
});

test('phone: make a folder, move the open database in and out with its menu, close the folder, delete it', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone layout');
  await page.goto('/#/settings');
  await createFolder(page, 'NFL');
  await moveWithMenu(page, 'Eras', 'NFL');
  const toggle = sidebar(page).getByRole('button', { name: /^NFL folder, 1 database$/ });
  await expect(toggle).toBeVisible();

  // Tap targets stay at least 44px tall on the phone.
  for (const target of [toggle, sidebar(page).getByRole('button', { name: 'Folder NFL actions' }), sidebar(page).getByRole('button', { name: 'Move Eras to a folder' })]) {
    expect((await target.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  await moveWithMenu(page, 'Eras', 'No folder');
  await expect(sidebar(page).getByRole('button', { name: /^NFL folder, 0 databases$/ })).toBeVisible();
  await moveWithMenu(page, 'Eras', 'NFL');
  await page.goto('/#/settings');
  await toggle.click();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeHidden();
  await toggle.click();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeVisible();

  page.once('dialog', (d) => void d.accept());
  await sidebar(page).getByRole('button', { name: 'Folder NFL actions' }).click();
  await page.getByRole('button', { name: 'Delete folder' }).click();
  await expect(toggle).toBeHidden();
  await expect(sidebar(page).getByRole('link', { name: 'Eras' })).toBeVisible();
});

test('folders survive an export and an import into a fresh LensIQ', async ({ page, request, isMobile }) => {
  test.skip(isMobile, 'same flow on both; desktop is enough');
  const folder = await (await request.post('/api/folders', { data: { name: 'NFL' } })).json();
  const eras = (await (await request.get('/api/databases')).json()).find((d: { name: string }) => d.name === 'Eras');
  await request.patch(`/api/databases/${eras.id}`, { data: { folderId: folder.id } });
  const file = await (await request.get('/api/export')).text();

  await request.post('/__e2e/reset');
  for (const idOrUrl of [JOB_SEARCH_DB_ID, ERAS_DB_ID]) await request.post('/api/databases', { data: { idOrUrl } });
  await page.goto('/#/settings');
  await page.locator('input[type="file"]').setInputFiles({ name: 'lensiq.json', mimeType: 'application/json', buffer: Buffer.from(file) });
  await expect(page.getByRole('status')).toHaveText('Imported 0 views, 0 dashboards and 1 folder.');
  await expect(sidebar(page).getByRole('group', { name: 'Folder NFL' }).getByRole('link', { name: 'Eras' })).toBeVisible();
});
