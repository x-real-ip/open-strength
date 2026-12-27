// What is left to eat today, from Open Nutrilog: on Today, and nothing when the apps aren't linked.
import { expect, test } from '@playwright/test';

// The answer of the link is faked in the browser; a service worker would fetch it past the fake.
test.use({ serviceWorkers: 'block' });

for (const lang of ['en', 'nl'] as const) {
  const T = (en: string, nl: string) => (lang === 'nl' ? nl : en);

  test(`food today (${lang})`, async ({ page, request }) => {
    expect((await request.post('/api/import/json', { data: { app: 'open-strength', tables: {} } })).ok()).toBeTruthy();
    const saved = await request.put('/api/profile', {
      data: { name: 'Test', language: lang, age: 40, heightCm: 180, weightKg: 80, level: 'intermediate', goal: 'hypertrophy', trainingDays: 2, sessionMinutes: 45, equipment: ['barbell', 'dumbbell', 'bench'], limitations: '', increments: { barbell: 2.5, dumbbell: 2, machine: 5, cable: 2.5, kettlebell: 4 } },
    });
    expect(saved.ok()).toBeTruthy();
    const food = page.getByRole('region', { name: T('Food today', 'Eten vandaag') });

    // Not linked: the page is there, the section isn't.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: T('Strength', 'Kracht') })).toBeVisible();
    await expect(food).toHaveCount(0);

    let today = { kcal: 1600, proteinG: 115, targetKcal: 2222, targetProteinG: 160 };
    await page.route('**/api/linked/nutrition', (route) => route.fulfill({ json: { status: 'ok', phase: null, today, facts: null, clash: null, stallNotes: {} } }));
    await page.reload();
    await expect(food).toContainText(T('45g protein to go', '45g eiwit te gaan'));
    await expect(food).toContainText(T('622kcal left', '622kcal over'));
    await expect(food).toContainText(T('115 of 160 g protein, 1600 of 2222 kcal', '115 van 160 g eiwit, 1600 van 2222 kcal'));

    today = { ...today, kcal: 2300, proteinG: 170 };
    await page.reload();
    await expect(food).toContainText(T('0g to go: protein reached', '0g te gaan: eiwit gehaald'));
    await expect(food).toContainText(T('78kcal above your target', '78kcal boven je doel'));
    await page.screenshot({ path: `test-results/shots/food-${lang}-${test.info().project.name}.png`, fullPage: true });
  });
}
