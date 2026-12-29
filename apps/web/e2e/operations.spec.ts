import { expect, test } from '@playwright/test';
import { heading, newFarm, open, watch } from './helpers';

test('inventory, tasks, reservoirs, equipment and harvest work end to end', async ({ page }) => {
  const problems = watch(page);
  await newFarm(page);

  await open(page, '/inventory', 'Smart Farm Inventory');
  const items = page.locator('section', { has: page.getByRole('heading', { name: 'Items' }) });
  await items.getByLabel('Name').fill('Urea');
  await items.getByLabel('Category').selectOption('fertilizer');
  await items.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Stock in/out' }).click();
  await page.getByLabel('Quantity').fill('40');
  await page.getByLabel('Unit cost ₹ (stock in)').fill('10');
  await page.getByRole('button', { name: 'Record movement' }).click();
  await expect(items.getByRole('cell', { name: '40.0 kg' })).toBeVisible();

  await open(page, '/tasks', 'Farm Tasks');
  await page.getByLabel('Title').fill('Apply urea');
  await page.getByLabel('Consumes item').selectOption({ label: 'Urea (40 kg)' });
  await page.getByLabel('Quantity consumed').fill('15');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Move Apply urea forward' }).click();
  await page.getByRole('region', { name: 'In Progress' }).getByRole('button', { name: 'Move Apply urea forward' }).click();
  await expect(page.getByRole('region', { name: 'Done' }).getByText('Apply urea')).toBeVisible();
  await open(page, '/inventory', 'Smart Farm Inventory');
  await expect(page.getByRole('cell', { name: '25.0 kg' })).toBeVisible();

  await open(page, '/reservoirs', 'Water Reservoirs');
  await page.getByLabel('Name').fill('Pond');
  await page.getByLabel('Capacity (L)').fill('20000');
  await page.getByLabel('Current level (L)').fill('12000');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Advance one day' }).click();
  await expect(page.getByText(/Last day:/)).toBeVisible();
  await page.screenshot({ path: 'test-results/reservoirs.png', fullPage: true });

  await open(page, '/workforce', 'Farm Workforce');
  await page.getByLabel('Name').fill('Meena');
  await page.getByLabel('Daily wage ₹').fill('450');
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await page.getByLabel('Worker', { exact: true }).selectOption({ label: 'Meena' });
  await page.getByRole('button', { name: 'Add', exact: true }).nth(1).click();
  await page.getByRole('button', { name: /Post ₹450 wages/ }).click();
  await expect(page.getByText('Posted', { exact: true })).toBeVisible();

  await open(page, '/equipment', 'Farm Equipment');
  await page.getByLabel('Name').fill('Tractor 1');
  await page.getByLabel('Purchase cost ₹').fill('600000');
  await page.getByRole('button', { name: 'Add', exact: true }).first().click();
  await expect(page.getByRole('cell', { name: 'Tractor 1' })).toBeVisible();

  await open(page, '/harvest', 'Smart Harvest Planner');
  await page.getByLabel('Plot', { exact: true }).selectOption({ index: 1 });
  await page.getByLabel('Actual yield (kg)').fill('2500');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('Root mean squared error')).toBeVisible();

  // Command palette reaches any screen from the keyboard.
  await page.keyboard.press('Control+k');
  await page.getByLabel('Command search').fill('water reser');
  await page.keyboard.press('Enter');
  await heading(page, 'Water Reservoirs');

  expect(problems).toEqual([]);
});
