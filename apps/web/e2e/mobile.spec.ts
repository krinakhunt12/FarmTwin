import { expect, test } from '@playwright/test';
import { FEATURES } from '../src/features/registry';
import { newFarm, open, watch } from './helpers';

test('the assistant answers and screens fit a phone', async ({ page }) => {
  test.setTimeout(240_000);
  const problems = watch(page);
  await newFarm(page);
  await open(page, '/copilot', 'FarmTwin AI');
  const box = page.getByRole('main').getByRole('textbox').last();
  await box.fill('Which plot needs water?');
  await box.press('Enter');
  await expect(page.getByRole('main').getByText(/North Block/).first()).toBeVisible();

  await page.setViewportSize({ width: 375, height: 740 });
  const wide: string[] = [];
  const paths = ['/dashboard', '/farms', '/builder', '/offline', ...FEATURES.map((f) => f.path)];
  for (const path of paths) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1 }).first(), path).toBeVisible();
    await page.waitForTimeout(600);
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    if (extra > 1) wide.push(`${path} +${extra}px`);
  }
  expect(wide).toEqual([]);
  expect(problems).toEqual([]);
});
