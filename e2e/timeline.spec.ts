import { expect, test, type Page } from '@playwright/test';

// Timeline views (#69), against the fixture's made-up league: Eras (bars), Games (markers), Teams (lanes).
const ERAS_ID = '2e2e2e2e2e2e4e2e8e2e2e2e2e2e2e2e';
const GAMES_ID = '3a3a3a3a3a3a4a3a8a3a3a3a3a3a3a3a';

test.beforeEach(async ({ request }) => {
  await request.post('/__e2e/reset');
  expect((await request.post('/api/databases', { data: { idOrUrl: GAMES_ID } })).status()).toBe(201);
});

async function addErasTimeline(page: Page) {
  await page.goto('/#/add');
  await page.getByLabel('Notion database link or ID').fill(ERAS_ID);
  await page.getByRole('button', { name: 'Add database' }).click();
  await expect(page.getByRole('heading', { name: 'Eras' })).toBeVisible();
  await page.getByRole('button', { name: '+ Add view' }).click();
  await page.getByRole('button', { name: /Timeline$/ }).click();
  await expect(page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: /Timeline/ })).toHaveAttribute('aria-current', 'page');
}

async function configure(page: Page) {
  await page.getByRole('button', { name: 'Timeline settings' }).click();
  const menu = page; // one menu is open at a time
  await expect(menu.getByRole('combobox', { name: 'Start', exact: true })).toHaveValue('start'); // the first number column, picked by default
  await menu.getByRole('combobox', { name: 'End', exact: true }).selectOption({ label: 'End Year' });
  await menu.getByRole('combobox', { name: 'Lanes by', exact: true }).selectOption({ label: 'Team' });
  await menu.getByRole('combobox', { name: 'Lane order', exact: true }).selectOption({ label: 'Line Order' });
  await menu.getByRole('combobox', { name: 'Bar color', exact: true }).selectOption({ label: 'Primary Color' });
  await menu.getByRole('combobox', { name: 'Marker at start', exact: true }).selectOption({ label: 'Marker' });
  await menu.getByRole('checkbox', { name: 'City' }).click();
  await expect(menu.getByRole('checkbox', { name: 'City' })).toBeChecked();
  await menu.getByRole('checkbox', { name: 'Team Name' }).click();
  await expect(menu.getByRole('checkbox', { name: 'Team Name' })).toBeChecked();
  await page.keyboard.press('Escape');
}

async function addGamesOverlay(page: Page) {
  await page.getByRole('button', { name: 'Overlays' }).click();
  await page.getByRole('button', { name: '+ Add overlay' }).click();
  const overlay = page.getByRole('group', { name: 'Overlay 1' });
  await expect(overlay.getByRole('combobox', { name: 'Database', exact: true })).toHaveValue(/.+/);
  await overlay.getByRole('combobox', { name: 'Database', exact: true }).selectOption({ label: 'Games' });
  await overlay.getByRole('combobox', { name: 'Position', exact: true }).selectOption({ label: 'Season' });
  await overlay.getByRole('combobox', { name: 'Winner marker', exact: true }).selectOption('filled');
  await overlay.getByRole('combobox', { name: 'Loser marker', exact: true }).selectOption('hollow');
  await overlay.getByRole('combobox', { name: 'Marker color', exact: true }).selectOption({ label: 'Type' });
  await overlay.getByRole('checkbox', { name: 'Game' }).click();
  await expect(overlay.getByRole('checkbox', { name: 'Game' })).toBeChecked();
  await page.keyboard.press('Escape');
}

const bars = (page: Page) => page.getByTestId('timeline-bar');
const lanes = (page: Page) => page.getByRole('list', { name: 'Lanes' }).getByRole('listitem');

test('build a timeline: lanes by relation in rollup order, colored bars, change markers', async ({ page }) => {
  await addErasTimeline(page);
  await configure(page);

  await expect(lanes(page)).toHaveText(['Port Ellis Bears', 'Riverton Hawks', 'Gray Owls']);
  await expect(bars(page)).toHaveCount(5);
  const lakeside = page.getByRole('button', { name: 'Lakeside Hawks, 1960–present, Riverton Hawks' });
  await expect(lakeside).toBeVisible();
  await expect(lakeside.locator('rect')).toHaveAttribute('fill', '#1d3a8a'); // the team's Primary Color rollup
  await expect(page.getByRole('button', { name: 'Port Ellis Bears, 1933–1969, Port Ellis Bears' }).locator('text')).toHaveAttribute('fill', '#000000'); // dark text on yellow
  await expect(page.getByTestId('timeline-change-marker')).toHaveCount(2); // Moved, Renamed

  await page.waitForTimeout(700); // settings save after a short pause
  await page.reload();
  await expect(lanes(page)).toHaveText(['Port Ellis Bears', 'Riverton Hawks', 'Gray Owls']);
});

test('overlay markers from another database land on the winner and loser lanes, with details on hover or tap', async ({ page, isMobile }) => {
  await addErasTimeline(page);
  await configure(page);
  await addGamesOverlay(page);

  const markers = page.getByTestId('timeline-marker');
  await expect(markers).toHaveCount(6); // three games, each on two lanes
  await expect(page.locator('[data-testid="timeline-marker"][data-style="filled"]')).toHaveCount(3);
  const legend = page.getByRole('list', { name: 'Timeline legend' });
  await expect(legend).toContainText('Winner');
  await expect(legend).toContainText('Loser');
  await expect(legend).toContainText('Final');

  const final1950 = page.getByRole('button', { name: 'League Final 1950, 1950, Winner: Riverton Hawks' });
  if (isMobile) await final1950.tap();
  else await final1950.hover();
  await expect(page.getByRole('tooltip')).toContainText('League Final 1950');
  await expect(page.getByRole('tooltip')).toContainText('1950 · Winner · Final');
});

test('markers at the same spot stack by default, and can go side by side or be grouped', async ({ page, request, isMobile }) => {
  // Two games in 1966 that the Hawks lost: both hollow markers land on the same spot of their lane.
  await request.post('/__e2e/notion/edit', { data: { pageId: 'game-3', prop: 'Season', value: 1966 } });
  await addErasTimeline(page);
  await configure(page);
  await addGamesOverlay(page);

  const markers = page.getByTestId('timeline-marker');
  await expect(markers).toHaveCount(6);
  const final = page.getByRole('button', { name: 'League Final 1966, 1966, Loser: Riverton Hawks' });
  const semi = page.getByRole('button', { name: 'Semifinal 1949, 1966, Loser: Riverton Hawks' });
  const center = async (marker: typeof final) => {
    const box = (await marker.locator('circle').nth(2).boundingBox())!;
    return { x: Math.round(box.x), y: Math.round(box.y) };
  };
  const layout = async () => {
    const [a, b] = [await center(final), await center(semi)];
    return { sameX: a.x === b.x, sameY: a.y === b.y };
  };
  // Stacked (the default): same position on the axis, one above the other.
  await expect.poll(layout).toEqual({ sameX: true, sameY: false });

  const setOverlap = async (label: string) => {
    await page.getByRole('button', { name: /^Overlays/ }).click();
    await page.getByRole('combobox', { name: 'Markers at the same spot', exact: true }).selectOption({ label });
    await page.keyboard.press('Escape');
  };
  await setOverlap('Side by side');
  await expect.poll(layout).toEqual({ sameX: false, sameY: true });

  await setOverlap('Grouped (one marker lists them all)');
  await expect(markers).toHaveCount(5);
  const group = page.getByRole('button', { name: '2 events at 1966: League Final 1966; Semifinal 1949: Riverton Hawks' });
  if (isMobile) await group.tap();
  else await group.hover();
  await expect(page.getByRole('tooltip')).toContainText('League Final 1966');
  await expect(page.getByRole('tooltip')).toContainText('Semifinal 1949');

  await page.waitForTimeout(700); // settings save after a short pause
  await page.reload();
  await expect(markers).toHaveCount(5);
});

test('clicking a bar opens its row; an edit made in Notion shows after a refresh', async ({ page, request }) => {
  await addErasTimeline(page);
  await configure(page);

  await page.getByRole('button', { name: /^Riverton Hawks, 1920–1959/ }).click();
  const panel = page.getByRole('dialog');
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('heading', { name: 'Riverton Hawks' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  // The open-ended era gets an end year in Notion.
  await request.post('/__e2e/notion/edit', { data: { pageId: 'era-2', prop: 'End Year', value: 1999 } });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('button', { name: 'Lakeside Hawks, 1960–1999, Riverton Hawks' })).toBeVisible();
});

test('a range clips the axis and hides lanes with nothing in it; rows without a start are listed', async ({ page, request }) => {
  await request.post('/__e2e/notion/edit', { data: { pageId: 'era-5', prop: 'Start Year', value: null } });
  await addErasTimeline(page);
  await configure(page);
  await expect(page.getByText('1 row has no Start Year.')).toBeVisible();
  await expect(lanes(page)).toHaveText(['Port Ellis Bears', 'Riverton Hawks']); // the Owls' only era has no start

  await page.getByRole('button', { name: 'Timeline settings' }).click();
  await page.getByLabel('From year').fill('1975');
  await page.keyboard.press('Escape');
  await expect(lanes(page)).toHaveText(['Port Ellis Bears', 'Riverton Hawks']);
  await expect(bars(page)).toHaveCount(2); // Grizzlies 1970–1999 and Lakeside 1960–present
});

test('a timeline works as a dashboard tile, and scrolls sideways on a phone without widening the page', async ({ page, isMobile }) => {
  await addErasTimeline(page);
  await configure(page);
  await page.waitForTimeout(700);

  await page.getByRole('button', { name: '+ New dashboard' }).click();
  await page.getByLabel('New dashboard name').fill('League');
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await page.getByRole('button', { name: 'Add views' }).click();
  await page.getByLabel('View to add').selectOption({ label: 'Eras · Timeline' });
  await page.getByRole('button', { name: 'Add to dashboard' }).click();
  await page.getByRole('button', { name: 'Done' }).click();

  const tile = page.getByRole('article').filter({ has: page.getByRole('link', { name: /Eras/ }) });
  await expect(tile.getByTestId('timeline')).toBeVisible();
  await expect(tile.getByTestId('timeline-bar')).toHaveCount(5);
  if (isMobile) {
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
});

test('zoom in with + to spread the timeline out and scroll sideways; the zoom is saved and set in settings too (#82)', async ({ page }) => {
  await addErasTimeline(page);
  await configure(page);
  const scroller = page.getByTestId('timeline-scroll');
  const zoom = page.getByTestId('timeline-zoom');
  await expect(zoom).toHaveText('Fit');
  await expect(page.getByRole('button', { name: 'Zoom out' })).toBeDisabled();
  const fitWidth = await scroller.evaluate((el) => el.scrollWidth);

  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await expect(zoom).toHaveText('4×');
  await expect.poll(() => scroller.evaluate((el) => el.scrollWidth)).toBeGreaterThan(fitWidth * 2);
  expect(await scroller.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
  await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect(page.getByRole('list', { name: 'Lanes' })).toBeInViewport(); // lane names stay pinned while scrolling

  await page.waitForTimeout(700);
  await page.reload();
  await expect(zoom).toHaveText('4×');
  await page.getByRole('button', { name: 'Timeline settings' }).click();
  await expect(page.getByRole('combobox', { name: 'Zoom', exact: true })).toHaveValue('4');
  await page.getByRole('combobox', { name: 'Zoom', exact: true }).selectOption('1');
  await page.keyboard.press('Escape');
  await expect(zoom).toHaveText('Fit');
});
