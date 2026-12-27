// The workout screen when things go wrong: a reload, and requests that fail halfway.
import { expect, test } from '@playwright/test';

// The service worker would answer before the faked failures below.
test.use({ serviceWorkers: 'block' });

test.beforeEach(async ({ page, request }) => {
  await request.post('/api/import/json', { data: { app: 'open-strength', tables: {} } });
  await request.put('/api/profile', {
    data: { age: 35, heightCm: 180, weightKg: 80, level: 'beginner', goal: 'hypertrophy', trainingDays: 2, sessionMinutes: 45, supersets: false, equipment: ['barbell', 'bench', 'dumbbell'], limitations: '' },
  });
  const { program } = await (await request.post('/api/programs/generate', { data: {} })).json();
  const { workout } = await (await request.post('/api/workouts', { data: { programDayId: program.days[0].id } })).json();
  await page.goto(`/workout/${workout.id}`);
});

test('a reload opens the exercise you were at', async ({ page }) => {
  const tabs = page.getByRole('tab');
  await expect(tabs.first()).toHaveAttribute('aria-selected', 'true');
  await tabs.nth(2).click();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
  await page.reload();
  await expect(tabs.nth(2)).toHaveAttribute('aria-selected', 'true');
});

test('a set that cannot be removed comes back; a workout that cannot be discarded stays', async ({ page }) => {
  page.on('dialog', (d) => void d.accept());
  await page.locator('.log-btn').click();
  const done = page.locator('.set-done');
  await expect(done).toHaveCount(1);

  await page.route('**/api/workouts/**', (route) => (route.request().method() === 'DELETE' ? route.abort() : route.fallback()));
  await page.getByRole('button', { name: 'Remove last set' }).click();
  await expect(page.getByText('The set could not be removed.')).toBeVisible();
  await expect(done).toHaveCount(1);

  const url = page.url();
  await page.getByRole('button', { name: 'Discard workout' }).click();
  await expect(page.getByText('No connection')).toBeVisible();
  expect(page.url()).toBe(url);

  await page.unroute('**/api/workouts/**');
  await page.getByRole('button', { name: 'Remove last set' }).click();
  await expect(done).toHaveCount(0);
  await page.reload();
  await expect(page.locator('.log-btn')).toBeVisible();
  await expect(done).toHaveCount(0);
});

test('a missing file is a 404, a page of the app opens the app', async ({ request }) => {
  expect((await request.get('/assets/index-old.js')).status()).toBe(404);
  const page = await request.get('/fitness');
  expect(page.status()).toBe(200);
  expect(page.headers()['content-type']).toContain('text/html');
});
