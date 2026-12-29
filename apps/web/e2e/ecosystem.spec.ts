import { expect, test, type Page } from '@playwright/test';
import { heading, newFarm, open, watch } from './helpers';

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/${name}.png`, fullPage: true });
const press = (page: Page, button: string) => page.getByRole('button', { name: button, exact: true }).click();
const see = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

test('insight, automation, assistant and ecosystem screens work', async ({ page }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(20_000);
  const problems = watch(page);
  await newFarm(page);

  for (const [path, title] of [
    ['/time-machine', 'Farm Time Machine'], ['/risks', 'Farm Risk Intelligence'], ['/benchmarks', 'Multi-Farm Benchmarking'],
    ['/versions', 'Farm Version Control'], ['/evaluation', 'Model Evaluation Center'], ['/passport', 'Farm Digital Passport'],
    ['/approvals', 'Approval Center'], ['/agents', 'Farm Intelligence Agents'], ['/workflows', 'Automation Workflows'],
    ['/copilot', 'FarmTwin AI'], ['/voice', 'Voice Assistant'], ['/disease', 'Crop Disease Check'],
  ]) {
    await open(page, path, title);
    await page.waitForLoadState('networkidle').catch(() => undefined);
    await shot(page, path.slice(1));
  }

  await open(page, '/map', 'Farm Map');
  await press(page, 'Add boundary');
  const map = page.locator('.leaflet-container');
  for (const position of [{ x: 300, y: 100 }, { x: 420, y: 100 }, { x: 420, y: 220 }, { x: 300, y: 220 }]) await map.click({ position });
  await see(page, /Area .* acres/);
  await press(page, 'Save');
  await expect(page.getByRole('cell', { name: 'Boundary' }).first()).toBeVisible();
  await shot(page, 'map');

  await open(page, '/market', 'Market Intelligence');
  const form = page.locator('form').filter({ has: page.getByLabel(/^Modal/) });
  await form.getByLabel(/^Commodity/).fill('Cotton');
  await form.getByLabel(/^Market/).fill('Rajkot');
  await form.getByLabel(/^Min/).fill('6800');
  await form.getByLabel(/^Modal/).fill('7200');
  await form.getByLabel(/^Max/).fill('7600');
  await form.getByRole('button', { name: 'Add', exact: true }).click();
  await see(page, 'Markets compared');
  await shot(page, 'market');

  await open(page, '/schemes', 'Government Scheme Explorer');
  await see(page, /Pradhan Mantri Krishi Sinchayee/);
  await shot(page, 'schemes');

  await open(page, '/community', 'Farmer Community');
  await page.getByLabel(/^Title/).fill('Drip trial notes');
  await page.getByLabel(/^Your experience/).fill('Less water used in the simulation.');
  await press(page, 'Publish');
  await expect(page.getByRole('heading', { name: 'Drip trial notes' })).toBeVisible();
  await shot(page, 'community');

  await open(page, '/marketplace', 'Agricultural Marketplace');
  await page.getByRole('tab', { name: 'Seller dashboard' }).click();
  await page.getByLabel(/^Shop name/).fill('E2E Shop');
  await press(page, 'Save shop');
  await page.getByLabel(/^Title/).fill('Drip kit');
  await page.getByLabel(/^Category/).selectOption('irrigation');
  await page.getByLabel(/^Price/).fill('500');
  await page.getByLabel(/^Stock/).fill('4');
  await press(page, 'Publish listing');
  await page.getByRole('tab', { name: 'Shop' }).click();
  await see(page, '4 available · No reviews');
  await shot(page, 'marketplace');

  await open(page, '/collaborate', 'Collaboration');
  await page.getByLabel(/^Label/).fill('Advisor view');
  await press(page, 'Create link');
  const href = await page.getByRole('link', { name: /\/shared\// }).getAttribute('href');
  await shot(page, 'collaborate');

  await open(page, '/learn', 'Learning Missions');
  await press(page, 'Drip');
  await see(page, /Drip delivers water/);
  await shot(page, 'learn');

  const visitor = await page.context().browser()!.newPage();
  await visitor.goto(`http://localhost:5173${href}`);
  await heading(visitor, 'E2E Farm');
  await visitor.close();

  expect(problems).toEqual([]);
});

test('records work offline and syncs it on reconnect', async ({ page, context }) => {
  test.setTimeout(180_000);
  await page.goto('http://localhost:4173/');
  const problems = watch(page);
  // The farm is created against the production build so its offline copy belongs to this origin.
  await page.goto('http://localhost:4173/register');
  await newFarmAt(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.getByRole('link', { name: 'Online', exact: true }).click();
  await heading(page, 'Offline work');
  await see(page, /North Block/);

  await context.setOffline(true);
  await page.reload();
  await heading(page, 'Offline work');
  await page.getByLabel('Amount in rupees').fill('320');
  await page.getByLabel('Description').fill('Offline twine');
  await press(page, 'Save expense');
  await see(page, 'Waiting to sync (1)');
  await shot(page, 'offline');

  await context.setOffline(false);
  await expect(page.getByText('Waiting to sync (0)')).toBeVisible({ timeout: 30_000 });
  expect(problems.filter((p) => !p.includes('page error'))).toEqual([]);
});

async function newFarmAt(page: Page) {
  await page.locator('input:not([type="email"]):not([type="password"]):not([type="checkbox"])').first().fill('Offline Farmer');
  await page.locator('input[type="email"]').fill(`off-${Date.now()}@example.com`);
  await page.locator('input[type="password"]').first().fill('E2eFarmer@2026');
  await page.locator('form button[type="submit"]').click();
  await page.getByRole('link', { name: /Create Farm|New Farm/ }).first().click();
  await page.getByPlaceholder('e.g., Gir Somnath Twin').fill('Offline Farm');
  await page.getByPlaceholder('e.g., Veraval Road').fill('Gondal Road');
  await page.getByRole('button', { name: 'Create Digital Twin' }).click();
  await heading(page, 'Offline Farm');
  await open(page, '/builder', 'Digital Farm Builder');
  await press(page, 'Add Plot');
  await page.getByLabel('Plot name').fill('North Block');
  await page.getByLabel('Area (ac)').fill('3');
  await press(page, 'Save');
  await expect(page.getByRole('button', { name: /North Block/ })).toBeVisible();
}
