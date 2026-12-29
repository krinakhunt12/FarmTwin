import { expect, test, type Page } from '@playwright/test';
import { newFarm, open, watch } from './helpers';

const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/shots/${name}.png`, fullPage: true });
const name = (page: Page, label: string, value: string) => page.getByLabel(label, { exact: true }).fill(value);
const press = (page: Page, button: string) => page.getByRole('button', { name: button, exact: true }).click();
const see = (page: Page, text: string | RegExp) => expect(page.getByText(text).first()).toBeVisible();

test('every simulation lab screen runs a scenario', async ({ page }) => {
  const problems = watch(page);
  await newFarm(page);

  await open(page, '/disasters', 'Disaster Simulation Center');
  await name(page, 'Scenario name', 'Dry spell');
  await press(page, 'Run simulation');
  await see(page, 'Baseline and disaster, by plot');
  await shot(page, 'disasters');

  await open(page, '/pests', 'Pest Outbreak Spread');
  await name(page, 'Scenario name', 'Aphids');
  await page.getByLabel('Starts in').selectOption({ index: 1 });
  await press(page, 'Run simulation');
  await see(page, 'Management strategies compared');
  await press(page, 'Play');
  await page.waitForTimeout(1500);
  await shot(page, 'pests');

  await open(page, '/rotation', 'Crop Rotation Planner');
  await page.getByRole('button', { name: 'Groundnut', exact: true }).dragTo(page.getByRole('button', { name: 'Year 1 kharif' }));
  await page.getByRole('button', { name: 'Wheat', exact: true }).click();
  await page.getByRole('button', { name: 'Year 1 rabi' }).click();
  await press(page, 'Simulate and save');
  await see(page, 'Season by season');

  await open(page, '/intercropping', 'Intercropping Lab');
  await name(page, 'Plan name', 'Cotton mix');
  await press(page, 'Run simulation');
  await see(page, 'Crop row layout');

  await open(page, '/drones', 'Drone Mission Center');
  await name(page, 'Name', 'Scout');
  await press(page, 'Add');
  await page.getByLabel('Drone', { exact: true }).selectOption({ label: 'Scout' });
  await page.getByLabel('Plot', { exact: true }).selectOption({ index: 1 });
  await press(page, 'Schedule');
  await press(page, 'Start');
  await see(page, /inspection — running/);
  await press(page, 'Pause');
  await press(page, 'Resume');
  await expect(page.getByText(/inspection — completed/)).toBeVisible({ timeout: 40_000 });
  await shot(page, 'drones');

  await open(page, '/soil', 'Soil Health Laboratory');
  await page.getByLabel('Plot', { exact: true }).selectOption({ index: 1 });
  await name(page, 'pH', '7.1');
  await name(page, 'Nitrogen (kg/ha)', '120');
  await press(page, 'Save sample');
  await see(page, /Possible deficiencies: Nitrogen/);

  await open(page, '/greenhouse', 'Greenhouse Simulation');
  await name(page, 'Name', 'House A');
  await press(page, 'Run simulation');
  await see(page, 'Greenhouse view');
  await shot(page, 'greenhouse');

  await open(page, '/hydroponics', 'Hydroponics and Vertical Farming');
  await name(page, 'Name', 'Rack room');
  await press(page, 'Build system');
  await press(page, 'Run 7 days');
  await see(page, /Last day:/);
  await shot(page, 'hydroponics');

  await open(page, '/solar', 'Solar and Pump Energy');
  await name(page, 'Scenario name', '5 kW');
  await press(page, 'Run simulation');
  await see(page, 'Hourly balance');

  await open(page, '/carbon', 'Carbon and Sustainability');
  await name(page, 'Quantity', '50');
  await press(page, 'Add');
  await see(page, 'By category');

  await open(page, '/insurance', 'Crop Insurance Simulator');
  await name(page, 'Scenario name', 'Basic cover');
  await press(page, 'Calculate');
  await see(page, 'Loss scenarios');

  await open(page, '/optimizer', 'Farm Strategy Optimiser');
  await name(page, 'Run name', 'First');
  await press(page, 'Search strategies');
  await see(page, 'Alternative strategies');
  await shot(page, 'optimizer');

  await open(page, '/tournament', 'Farm Simulation Tournament');
  await name(page, 'Tournament name', 'Water cup');
  await press(page, 'Start tournament');
  await see(page, 'Ranking');
  await shot(page, 'tournament');

  expect(problems).toEqual([]);
});
