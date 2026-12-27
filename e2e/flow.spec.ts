// The main flow in both languages: set up a profile, get a program, do a workout, log activity, use the menus.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

/** Fail the test on any error the page logs or throws. */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  return errors;
}

test.beforeEach(async ({ request }) => {
  // Importing an empty export wipes all data, so every test starts without a profile.
  const res = await request.post('/api/import/json', { data: { app: 'open-strength', tables: {} } });
  expect(res.ok()).toBeTruthy();
});

for (const lang of ['en', 'nl'] as const) {
  const T = (en: string, nl: string) => (lang === 'nl' ? nl : en);

  test(`profile → program → workout → summary (${lang})`, async ({ page }) => {
    const errors = collectErrors(page);
    page.on('dialog', (d) => void d.accept());

    // A new user sees English and is asked to set up a profile.
    await page.goto('/');
    await page.getByRole('link', { name: 'Set up your profile' }).click();
    if (lang === 'nl') await page.getByRole('button', { name: 'Nederlands' }).click();
    await expect(page.getByRole('heading', { name: T('Set up your profile', 'Profiel instellen') })).toBeVisible();

    await page.getByLabel(T('Name', 'Naam')).fill('Test');
    await page.getByRole('button', { name: '2', exact: true }).click();
    await page.getByRole('button', { name: T('Save and make my program', 'Opslaan en programma maken') }).click();

    // Without AI the app builds a rule-based program and opens it.
    await expect(page).toHaveURL(/\/program$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(T('Full body A/B for muscle growth', 'Full body A/B voor spiermassa'));
    await expect(page.getByText(T('Workout 1 of 12', 'Training 1 van 12'))).toBeVisible();

    // The program explains its goal and the reason for every exercise.
    await page.getByRole('tab', { name: T('Goal and why', 'Doel en waarom') }).click();
    await expect(page.getByRole('heading', { name: T('Goal of this program', 'Doel van dit programma') })).toBeVisible();
    await expect(page.getByRole('heading', { name: T('Why these exercises: Full body A', 'Waarom deze oefeningen: Full body A') })).toBeVisible();

    // Today is about movement; the next gym workout is one of the ways to earn points.
    await page.goto('/');
    await expect(page.getByRole('heading', { name: T('Strength', 'Kracht') })).toBeVisible();
    await page.getByRole('button', { name: T('Start workout', 'Start training') }).click();
    await expect(page).toHaveURL(/\/workout\/\d+$/);

    // Log every set with the prefilled weight and reps; the app moves on by itself.
    const log = page.locator('.log-btn');
    await expect(log).toBeVisible();
    let logged = 0;
    while (logged < 40 && (await log.isVisible())) {
      await log.click();
      logged++;
      await page.waitForTimeout(150);
    }
    expect(logged).toBeGreaterThanOrEqual(8);
    // Every exercise shows a check mark in the strip once all its sets are logged.
    await expect(page.locator('.strip button:not(.done)')).toHaveCount(0);
    await page.getByRole('button', { name: T('Finish', 'Afronden') }).click();

    // Summary: the engine's advice for every exercise.
    await expect(page).toHaveURL(/\/summary$/);
    await expect(page.getByRole('heading', { name: T('Next workout', 'Volgende training') })).toBeVisible();
    const outcomes = page.locator('.outcome');
    await expect(outcomes.first()).toBeVisible();
    expect(await outcomes.count()).toBeGreaterThanOrEqual(4);
    await expect(outcomes.first().locator('.reason')).not.toBeEmpty();

    // Back on Today the next workout is number 2.
    await page.getByRole('link', { name: T('Done', 'Klaar') }).click();
    await expect(page.getByText(T('Workout 2 of 12', 'Training 2 van 12'))).toBeVisible();

    // The finished workout counts as activity: 5 min (the minimum) of a strength circuit at 5.8 MET is 8 points.
    await expect(page.locator('.today-points')).toHaveText('8');
    // The daily goal, on the first day: nothing carried over yet.
    await expect(page.locator('.today-goal')).toHaveText('/ 100');
    await expect(page.locator('.today-status')).toHaveText(T('92 to go', 'Nog 92 te gaan'));
    await page.getByRole('navigation', { name: T('Main menu', 'Hoofdmenu') }).getByRole('link', { name: 'Week', exact: true }).click();
    await expect(page).toHaveURL(/\/activity$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Week' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Strength circuit with supersets/ })).toContainText('Gym');

    // Log an activity: pick it, tap 60 minutes, see the points before saving.
    await page.getByRole('button', { name: T('Log activity', 'Activiteit loggen') }).click();
    await page.getByRole('searchbox', { name: T('Search activities', 'Zoek activiteiten') }).fill('commute');
    await page.getByRole('button', { name: /Cycling, commute/ }).click();
    await page.getByRole('button', { name: '60', exact: true }).click();
    await expect(page.locator('.act-preview')).toContainText(T('117 points', '117 punten'));
    await expect(page.locator('.act-preview')).toContainText(T('estimate, gross', 'schatting, bruto'));
    await page.getByRole('button', { name: T('Save activity', 'Activiteit opslaan') }).click();
    // The sheet closes once the entry is stored on the device.
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.locator('.list').getByRole('button', { name: /Cycling, commute/ })).toContainText('117');

    // Steps for today: 10,000 steps are 100 points.
    await page.getByLabel(T('Step total for the day', 'Stappentotaal van de dag')).fill('10000');
    await page.getByRole('button', { name: T('Save steps', 'Stappen opslaan') }).click();
    await expect(page.locator('.week-total')).toHaveText('225');
    await expect(page.getByText(T('125 comes off the next days', '125 gaat van de volgende dagen af'))).toBeVisible();

    // Back on Today, what you logged by hand is one tap away: another hour of cycling.
    const menu = page.getByRole('navigation', { name: T('Main menu', 'Hoofdmenu') });
    await menu.getByRole('link', { name: T('Today', 'Vandaag'), exact: true }).click();
    await page.locator('.quick-log').getByRole('button', { name: /Cycling, commute/ }).click();
    await expect(page.locator('.today-points')).toHaveText('342');
    await expect(page.locator('.today-status')).toContainText(T('242 comes off', '242 gaat van'));

    // Strength training has its own section with the workout, program, exercises and progress.
    await menu.getByRole('link', { name: 'Fitness', exact: true }).click();
    await expect(page).toHaveURL(/\/fitness$/);
    await expect(page.getByText(T('Workout 2 of 12', 'Training 2 van 12'))).toBeVisible();
    await page.getByRole('navigation', { name: 'Fitness' }).getByRole('link', { name: T('Progress', 'Voortgang') }).click();
    await expect(page.getByRole('heading', { level: 1, name: T('Progress', 'Voortgang') })).toBeVisible();

    // Without Open Nutrilog configured the profile says so, and nothing else changes.
    await page.goto('/profile');
    await expect(page.getByText(T('Nutrition: not linked', 'Voeding: niet gekoppeld'))).toBeVisible();

    expect(errors).toEqual([]);
  });
}

test.describe('exercise library', () => {
  // Its photos come from GitHub: a local stand-in keeps the test independent of that. A service worker would fetch around it.
  test.use({ serviceWorkers: 'block' });
  test('the exercise library filters and opens a guide', async ({ page, request }) => {
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await page.route('https://raw.githubusercontent.com/**', (route) => route.fulfill({ contentType: 'image/png', body: pixel }));
    const errors = collectErrors(page);
    await request.put('/api/profile', {
      data: { age: 35, heightCm: 180, weightKg: 80, level: 'beginner', goal: 'hypertrophy', trainingDays: 2, sessionMinutes: 45, equipment: ['barbell', 'bench', 'dumbbell'], limitations: '' },
    });
    await page.goto('/exercises');
    await page.getByRole('searchbox', { name: 'Search exercises' }).fill('bench press');
    await page.getByRole('link', { name: /Barbell bench press/ }).first().click();
    await expect(page.getByRole('heading', { level: 1, name: 'Barbell bench press' })).toBeVisible();
    await expect(page.locator('.steps li').first()).toContainText('Lie on the bench');
    expect(errors).toEqual([]);
  });
});

/** A profile and a rule-based program (30 minutes, two days, supersets on), without clicking through the setup. */
async function setUpProgram(request: APIRequestContext) {
  await request.put('/api/profile', {
    data: { age: 35, heightCm: 180, weightKg: 80, level: 'beginner', goal: 'hypertrophy', trainingDays: 2, sessionMinutes: 30, supersets: true, equipment: ['barbell', 'bench', 'dumbbell', 'cable', 'machine'], limitations: '' },
  });
  await request.post('/api/programs/generate', { data: {} });
}

test('turning supersets off splits them in the current program', async ({ page, request }) => {
  const errors = collectErrors(page);
  await setUpProgram(request);
  await page.goto('/program');
  await expect(page.locator('.list-row .ss').first()).toHaveText('A1');

  await page.goto('/profile');
  await page.getByRole('group', { name: 'Supersets' }).getByRole('button', { name: 'Off' }).click();
  await expect(page.getByText('Saving splits the supersets in your current program')).toBeVisible();
  await page.getByRole('button', { name: 'Save profile' }).click();
  await expect(page.getByText('Profile saved')).toBeVisible();

  await page.goto('/program');
  await expect(page.locator('.list-row')).toHaveCount(4);
  await expect(page.locator('.list-row .ss')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a set can be skipped, and logged after all', async ({ page, request }) => {
  const errors = collectErrors(page);
  await setUpProgram(request);
  await page.goto('/fitness');
  await page.getByRole('button', { name: 'Start workout' }).click();
  const tabs = page.locator('.strip button');
  await page.getByRole('button', { name: 'Skip set' }).click();
  // On to the superset partner, without a rest.
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.first()).toContainText('1/3');
  await expect(page.locator('.dock')).toHaveCount(0);

  await tabs.first().click();
  await page.getByRole('button', { name: 'Set 1 skipped, tap to log it after all' }).click();
  await page.locator('.log-btn').click();
  await expect(page.getByRole('button', { name: 'Set 1, tap to change' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('exercises can be reordered during a workout, as superset blocks', async ({ page, request }) => {
  const errors = collectErrors(page);
  await setUpProgram(request);
  await page.goto('/fitness');
  await page.getByRole('button', { name: 'Start workout' }).click();
  const tabs = page.locator('.strip button .lbl');
  await expect(tabs.first()).toBeVisible();
  const before = await tabs.allTextContents();

  await page.getByRole('button', { name: 'Change order' }).click();
  const sheet = page.getByRole('dialog', { name: 'Change order' });
  await expect(sheet.locator('.reorder-row')).toHaveCount(2);
  await sheet.getByRole('button', { name: /down$/ }).first().click();
  await sheet.getByLabel('Also keep this order in the program').check();
  await sheet.getByRole('button', { name: 'Save order' }).click();
  await expect(sheet).toBeHidden();

  const name = (label: string) => label.replace(/^[AB]\d /, '');
  const expected = [before[2], before[3], before[0], before[1]].map(name);
  await expect.poll(async () => (await tabs.allTextContents()).map(name)).toEqual(expected);
  // Nothing was logged yet, so the workout starts with the new first exercise.
  await expect(page.locator('.ex-head h2')).toContainText(expected[0]);

  await page.goto('/program');
  await expect(page.locator('.list-row .title').first()).toContainText(expected[0]);
  expect(errors).toEqual([]);
});

test('a finished workout can be edited', async ({ page, request }) => {
  const errors = collectErrors(page);
  page.on('dialog', (d) => void d.accept());
  await setUpProgram(request);
  await page.goto('/fitness');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.locator('.log-btn').click();
  await expect(page.locator('.strip button').first()).toContainText('1/3');
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(page).toHaveURL(/\/summary$/);
  await expect(page.locator('.outcome')).toHaveCount(1);

  await page.getByRole('link', { name: 'Edit workout' }).click();
  const exercises = page.locator('.edit-exercise');
  await expect(exercises).toHaveCount(4);
  await exercises.first().getByLabel('Set 1: reps', { exact: true }).fill('11');
  await exercises.first().getByRole('button', { name: 'Add a set' }).click();
  await exercises.nth(1).getByRole('button', { name: 'Add a set' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page).toHaveURL(/\/summary$/);
  await expect(page.locator('.outcome')).toHaveCount(2);
  await expect(page.locator('.outcome').first().locator('.sets-line')).toContainText(/×11, .*×11/);
  expect(errors).toEqual([]);
});
