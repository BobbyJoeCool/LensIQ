/** Chart bar limit, the Other bar and angled category names (#87). */
import { expect, test, type Page } from '@playwright/test';

const JOB_SEARCH_ID = '1f2e3d4c5b6a47988796a5b4c3d2e1f0';

test.beforeEach(async ({ request }) => {
  await request.post('/__e2e/reset');
  await request.post('/__e2e/notion/add-row'); // a third company, Fabrikam Health
});

/**
 * Connects the fixture Job Search database (three companies, with the added row) and adds a bar chart by Company.
 * @param page The page.
 */
async function addCompanyChart(page: Page) {
  await page.goto('/#/add');
  await page.getByLabel('Notion database link or ID').fill(JOB_SEARCH_ID);
  await page.getByRole('button', { name: 'Add database' }).click();
  await expect(page.getByRole('heading', { name: 'Job Search Tracker' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add view' }).click();
  await page.getByRole('button', { name: /Chart$/ }).click();
  await expect(page.locator('.recharts-surface')).toBeVisible();
  await page.getByRole('button', { name: 'Chart settings' }).click();
  await page.getByRole('combobox', { name: 'X-axis', exact: true }).selectOption({ label: 'Company' });
}

/**
 * The names under the chart's bars, in order.
 * @param page The page.
 * @returns A locator for the category labels.
 */
const names = (page: Page) => page.locator('.chart-category-label text');

test('a bar limit combines the rest into Other, which can be hidden, and All shows every bar; it is saved', async ({ page }) => {
  await addCompanyChart(page);
  await expect(names(page)).toHaveCount(3);

  await page.getByRole('combobox', { name: 'Max bars' }).selectOption('2');
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).last()).toHaveText('Other');

  const otherBar = page.getByRole('checkbox', { name: 'Other bar' });
  await otherBar.click();
  await expect(otherBar).not.toBeChecked();
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).filter({ hasText: 'Other' })).toHaveCount(0);

  await page.getByRole('combobox', { name: 'Max bars' }).selectOption('all');
  await expect(otherBar).toBeHidden(); // nothing left over to combine
  await expect(names(page)).toHaveCount(3);

  await page.getByRole('combobox', { name: 'Max bars' }).selectOption('2');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(700); // settings save after a short pause
  await page.reload();
  await expect(page.locator('.recharts-surface')).toBeVisible();
  await expect(names(page)).toHaveCount(2);
  await expect(names(page).filter({ hasText: 'Other' })).toHaveCount(0); // still hidden
});

test('category names can be flat, 45° or vertical, and every name is drawn', async ({ page, isMobile }) => {
  await addCompanyChart(page);
  const angle = page.getByRole('combobox', { name: 'Label angle' });
  await expect(angle).toHaveValue('auto');
  await expect(names(page)).toHaveCount(3);
  // Auto: the three names fit flat on a desktop, and tilt on a phone's narrow chart.
  if (isMobile) await expect(names(page).first()).toHaveAttribute('transform', 'rotate(-45)');
  else await expect(names(page).first()).not.toHaveAttribute('transform', /rotate/);

  await angle.selectOption('flat');
  await expect(names(page)).toHaveCount(3);
  await expect(names(page).first()).not.toHaveAttribute('transform', /rotate/);

  await angle.selectOption('90');
  await expect(names(page)).toHaveCount(3);
  await expect(names(page).first()).toHaveAttribute('transform', 'rotate(-90)');
  await expect(names(page)).toHaveText(['Northwind Labs', 'Contoso Analytics', 'Fabrikam Health'].sort((a, b) => a.localeCompare(b)));

  await angle.selectOption('45');
  await expect(names(page).first()).toHaveAttribute('transform', 'rotate(-45)');

  // Sideways bars list names down the side, so the angle setting isn't offered there.
  await page.getByRole('checkbox', { name: 'Horizontal' }).click();
  await expect(angle).toBeHidden();
});
