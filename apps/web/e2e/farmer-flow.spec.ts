import { expect, test, type Page } from '@playwright/test';

/** Fails the test on any uncaught page error or server error response. */
function watch(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
  });
  return problems;
}

const heading = (page: Page, name: string | RegExp) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

async function open(page: Page, path: string, title: string) {
  await page.locator(`a[href="${path}"]`).first().click();
  await heading(page, title);
}

test('a new farmer builds, simulates, irrigates, plans and reports', async ({ page }) => {
  const problems = watch(page);
  const email = `e2e-${Date.now()}@example.com`;

  await page.goto('/register');
  await page.locator('input:not([type="email"]):not([type="password"]):not([type="checkbox"])').first().fill('E2E Farmer');
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').first().fill('E2eFarmer@2026');
  await page.locator('form button[type="submit"]').click();
  await expect(page).toHaveURL(/\/dashboard/);

  // The session survives a reload through the refresh cookie alone.
  await page.reload();
  await expect(page).toHaveURL(/\/dashboard/);
  await heading(page, 'Farm Command Center');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('eyJ');

  await page.getByRole('link', { name: /Create Farm|New Farm/ }).first().click();
  await page.getByPlaceholder('e.g., Gir Somnath Twin').fill('E2E Test Farm');
  await page.getByPlaceholder('e.g., Veraval Road').fill('Gondal Road');
  await page.getByRole('button', { name: 'Create Digital Twin' }).click();
  await heading(page, 'E2E Test Farm');

  await open(page, '/builder', 'Digital Farm Builder');
  await page.getByRole('button', { name: 'Add Plot' }).click();
  await page.getByLabel('Plot name').fill('North Block');
  await page.getByLabel('Area (ac)').fill('3');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByRole('button', { name: /North Block, Groundnut/ }).click();
  await expect(page.getByText('Plot Inspector')).toBeVisible();
  await page.getByLabel('Add farm component').selectOption('water_tank');
  await expect(page.getByTitle(/Water Tank \d/)).toBeVisible();
  await page.screenshot({ path: 'test-results/builder.png' });
  await page.getByRole('button', { name: '3D' }).click();
  await expect(page.locator('canvas')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/builder-3d.png' });

  await open(page, '/sensors', 'Virtual IoT Sensors');
  await page.getByRole('button', { name: /Step|Tick/ }).first().click();
  await page.screenshot({ path: 'test-results/sensors.png' });

  await open(page, '/growth', 'Crop Growth Simulator');
  await page.getByRole('button', { name: 'Simulate +10%' }).click();
  await expect(page.getByText('Days left')).toBeVisible();

  await open(page, '/irrigation', 'Smart Irrigation Management');
  await page.getByLabel('Litres').fill('5000');
  await page.locator('form').getByRole('button', { name: 'Irrigate Now' }).click();
  await expect(page.getByRole('cell', { name: '5,000' })).toBeVisible();

  await open(page, '/yield', 'Explainable Yield Estimation');
  await expect(page.getByText('Expected').first()).toBeVisible();

  await open(page, '/what-if', 'What-If Farming Simulation Lab');
  await expect(page.getByText('Field side by side')).toBeVisible();
  await page.getByRole('button', { name: 'Save Scenario' }).click();
  await expect(page.getByText('Scenario saved')).toBeVisible();
  await page.screenshot({ path: 'test-results/what-if.png', fullPage: true });
  await open(page, '/scenarios', 'Saved Scenario Comparison');
  await expect(page.getByText('Drought -30% + Drip Upgrade')).toBeVisible();

  await open(page, '/expenses', 'Farming Expense Management');
  await page.getByPlaceholder('e.g. Drip filter cleaning').fill('E2E seed purchase');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('cell', { name: 'E2E seed purchase' })).toBeVisible();

  await open(page, '/reports', 'Reports & Export');
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF' }).first().click();
  expect((await download).suggestedFilename()).toContain('.pdf');

  expect(problems).toEqual([]);
});

test('landing demo, every farmer page, Gujarati and mobile layout', async ({ page }) => {
  const problems = watch(page);
  await page.goto('/');
  await expect(page.getByText('Grow Smarter Before You Grow.')).toBeVisible();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/landing.png' });
  await page.getByRole('button', { name: /Explore Live Demo/i }).click();
  await heading(page, 'Farm Command Center');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'test-results/dashboard.png', fullPage: true });

  const pages: Array<[string, string]> = [
    ['/farms', 'My Digital Farms'], ['/crops', 'Crop Database'], ['/budgets', 'Budget Management'],
    ['/profitability', 'Crop Profitability Comparison'], ['/sustainability', 'Sustainability Dashboard'], ['/weather', 'Weather Monitoring'],
    ['/recommendations', 'Intelligent Recommendations'], ['/notifications', 'Alerts & Notifications'],
    ['/knowledge', 'Agricultural Knowledge Center'], ['/settings', 'Account & Preferences'],
  ];
  for (const [path, title] of pages) await open(page, path, title);

  await page.getByLabel('Preferred Language').selectOption('gu');
  await heading(page, 'ખાતું અને પસંદગીઓ');
  await page.getByLabel(/Preferred Language|પસંદ/).first().selectOption('en');

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/dashboard');
  await heading(page, 'Farm Command Center');
  await page.screenshot({ path: 'test-results/mobile.png' });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  expect(problems).toEqual([]);
});

for (const [role, path, title] of [['admin', '/admin', 'Administrator Console'], ['expert', '/expert', 'Agricultural Expert Portal']] as const) {
  test(`${role} portal`, async ({ page }) => {
    const problems = watch(page);
    await page.goto('/login');
    await page.locator('input[type="email"]').fill(`${role}@farmtwin.demo`);
    await page.locator('input[type="password"]').fill('FarmTwin@2026');
    await page.locator('form button[type="submit"]').click();
    await heading(page, title); // staff land on their own portal
    if (role === 'admin') {
      for (const tab of ['Crop database', 'Simulation rules', 'Logs']) await page.getByRole('tab', { name: tab }).click();
      await page.getByRole('tab', { name: 'Crop database' }).click();
      await page.getByRole('button', { name: 'Edit' }).first().click();
      await page.getByRole('button', { name: 'Save crop' }).click();
      await expect(page.getByRole('button', { name: 'Save crop' })).toBeHidden();
    } else {
      await page.getByLabel('Title', { exact: true }).fill('Check drip lines');
      await page.getByLabel('Explanation').fill('Uneven moisture suggests a blocked emitter.');
      await page.getByLabel('Suggested action').fill('Inspect and flush the drip lines.');
      await page.getByRole('button', { name: 'Publish', exact: true }).click();
      await expect(page.getByText('Recommendation published.')).toBeVisible();
    }
    await page.screenshot({ path: `test-results/${role}.png`, fullPage: true });
    expect(problems).toEqual([]);
  });
}
