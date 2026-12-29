import { expect, type Page } from '@playwright/test';

export function watch(page: Page) {
  const problems: string[] = [];
  page.on('pageerror', (e) => { console.log(`page error: ${e.stack}`); problems.push(`page error: ${e.message}`); });
  page.on('response', (r) => {
    if (r.url().includes('/api/') && r.status() >= 500) problems.push(`${r.status()} ${r.url()}`);
  });
  page.on('dialog', (d) => void d.accept());
  return problems;
}

export const heading = (page: Page, name: string | RegExp) => expect(page.getByRole('heading', { level: 1, name })).toBeVisible();

export async function open(page: Page, path: string, title: string) {
  await page.locator(`a[href="${path}"]`).first().click();
  await heading(page, title);
}

/** Registers a fresh farmer with one farm and one plot. */
export async function newFarm(page: Page) {
  await page.goto('/register');
  await page.locator('input:not([type="email"]):not([type="password"]):not([type="checkbox"])').first().fill('E2E Farmer');
  await page.locator('input[type="email"]').fill(`e2e-${Date.now()}-${Math.random().toString(36).slice(2, 7)}@example.com`);
  await page.locator('input[type="password"]').first().fill('E2eFarmer@2026');
  await page.locator('form button[type="submit"]').click();
  await page.getByRole('link', { name: /Create Farm|New Farm/ }).first().click();
  await page.getByPlaceholder('e.g., Gir Somnath Twin').fill('E2E Farm');
  await page.getByPlaceholder('e.g., Veraval Road').fill('Gondal Road');
  await page.getByRole('button', { name: 'Create Digital Twin' }).click();
  await heading(page, 'E2E Farm');
  await open(page, '/builder', 'Digital Farm Builder');
  await page.getByRole('button', { name: 'Add Plot' }).click();
  await page.getByLabel('Plot name').fill('North Block');
  await page.getByLabel('Area (ac)').fill('3');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: /North Block/ })).toBeVisible();
}
