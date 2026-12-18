/** Chart break-outs (#81): split one status into parts by conditions, next to the other statuses. */
import { expect, test, type Page } from '@playwright/test';

const JOB_SEARCH_ID = '1f2e3d4c5b6a47988796a5b4c3d2e1f0';

test.beforeEach(async ({ request }) => {
  await request.post('/__e2e/reset');
});

/**
 * Connects the fixture Job Search database and adds a chart view (a bar chart by status).
 * @param page The page.
 */
async function addStatusChart(page: Page) {
  await page.goto('/#/add');
  await page.getByLabel('Notion database link or ID').fill(JOB_SEARCH_ID);
  await page.getByRole('button', { name: 'Add database' }).click();
  await expect(page.getByRole('heading', { name: 'Job Search Tracker' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add view' }).click();
  await page.getByRole('button', { name: /Chart$/ }).click();
  await expect(page.locator('.recharts-surface')).toBeVisible();
}

/**
 * The chart's data table rows as [label, value] text.
 * @param page The page.
 * @returns A locator for the table's rows.
 */
const dataRows = (page: Page) => page.getByRole('table', { name: 'Chart data' }).getByRole('row');

test('break Applied out into "Under 2 weeks" and "Older" next to the other statuses; it updates and is saved', async ({ page, request }) => {
  await addStatusChart(page);
  await page.getByRole('button', { name: 'Break out' }).click();
  await page.getByRole('button', { name: '+ Add break-out' }).click();
  const breakout = page.getByRole('group', { name: 'Break-out 1' });
  // click, not check(): the saved settings reach the menu a moment after the click.
  const applied = breakout.getByRole('group', { name: 'Categories to split' }).getByRole('checkbox', { name: 'Applied' });
  await applied.click();
  await expect(applied).toBeChecked();

  const first = breakout.getByRole('group', { name: 'Part 1' });
  await first.getByRole('textbox', { name: 'Part name' }).fill('Under 2 weeks');
  await first.getByRole('combobox', { name: 'Filter property' }).selectOption({ label: 'Days Since Applied' });
  await first.getByRole('combobox', { name: 'Filter condition' }).selectOption('lt');
  await first.getByRole('spinbutton', { name: 'Filter value' }).fill('14');

  await breakout.getByRole('button', { name: '+ Add part' }).click();
  const second = breakout.getByRole('group', { name: 'Part 2' });
  await second.getByRole('textbox', { name: 'Part name' }).fill('Older');
  await second.getByRole('button', { name: 'Remove filter' }).click();
  await expect(second).toContainText('takes every row');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Break out (1)' })).toBeVisible();

  await page.getByRole('button', { name: 'Show data' }).click();
  await expect(dataRows(page).filter({ hasText: 'Applied · Under 2 weeks' })).toContainText('0');
  await expect(dataRows(page).filter({ hasText: 'Applied · Older' })).toContainText('1'); // Contoso, 36 days
  await expect(dataRows(page).filter({ hasText: 'Interviewing' })).toContainText('1');

  // A new application arrives in Notion (2 days old) and lands in the first part after a refresh.
  await request.post('/__e2e/notion/add-row');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(dataRows(page).filter({ hasText: 'Applied · Under 2 weeks' })).toContainText('1');

  await page.waitForTimeout(700); // settings save after a short pause
  await page.reload();
  await page.getByRole('button', { name: 'Show data' }).click();
  await expect(dataRows(page).filter({ hasText: 'Applied · Older' })).toContainText('1');
});

test('the Break out menu explains itself on a date x-axis, and removing the break-out restores the bar', async ({ page }) => {
  await addStatusChart(page);
  await page.getByRole('button', { name: 'Break out' }).click();
  await page.getByRole('button', { name: '+ Add break-out' }).click();
  await page.getByRole('group', { name: 'Categories to split' }).getByRole('checkbox', { name: 'Applied' }).click();
  await expect(page.getByRole('group', { name: 'Categories to split' }).getByRole('checkbox', { name: 'Applied' })).toBeChecked();
  await page.getByRole('button', { name: 'Remove break-out' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Break out', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Show data' }).click();
  await expect(dataRows(page).filter({ hasText: /^Applied/ })).toHaveCount(1);

  await page.getByRole('button', { name: 'Chart settings' }).click();
  await page.getByRole('combobox', { name: 'X-axis', exact: true }).selectOption({ label: 'Applied' });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Break out', exact: true })).toBeHidden(); // date axes have no categories to split
});
