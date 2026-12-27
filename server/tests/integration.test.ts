// The link with Open Nutrilog: token-only integration API, data one way (weigh-ins come in from Open Nutrilog,
// nothing goes out), quiet degradation, and nutrition as context only: weights never change because of it.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startTestDb } from './helpers.ts';

process.env.WEB_DIR = '/nonexistent';
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
const testDb = await startTestDb();

// A fake Open Nutrilog that records what it receives.
const received: { method: string; url: string; auth: string; body: string }[] = [];
let nutrilogDown = false;
let days: unknown[] = [];
let phase: Record<string, unknown> = {
  phase: 'cut',
  ratePctPerWeek: 0.75,
  estimatedTdee: 2600,
  proteinGPerKg: 2,
  avgProteinGPerKg14d: 1.3,
  avgEnergyBalance14d: -650,
  loggedDays14d: 12,
};
const fake = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (nutrilogDown) {
      res.writeHead(503).end();
      return;
    }
    received.push({ method: req.method!, url: req.url!, auth: String(req.headers.authorization), body });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/integration/v1/phase') res.end(JSON.stringify(phase));
    else if (req.url?.startsWith('/api/integration/v1/days?')) res.end(JSON.stringify(days));
    else res.end(JSON.stringify({ ok: true }));
  });
});
await new Promise<void>((r) => fake.listen(0, '127.0.0.1', r));
const fakeUrl = `http://127.0.0.1:${(fake.address() as any).port}`;

const { config } = await import('../config.ts');
const { openDb, closeDb } = await import('../db.ts');
const { initAuth } = await import('../auth.ts');
const { buildApp } = await import('../app.ts');
const { trendOf } = await import('../services/stats.ts');
const { clearNutrilogCache, goalClash, stallNote } = await import('../services/nutrilog.ts');

await openDb(testDb.url);
await initAuth();
const app = await buildApp();

after(async () => {
  await app.close();
  fake.close();
  await closeDb();
  await testDb.stop();
});

const TOKEN = 'nutrilog-to-strength-token';
const call = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
  const res = await app.inject({ method: method as any, url, payload: payload as any, headers });
  return { status: res.statusCode, body: res.headers['content-type']?.toString().includes('json') ? res.json() : res.body };
};
const bearer = { authorization: `Bearer ${TOKEN}` };
const WORKOUTS = '/api/integration/v1/workouts?from=2026-01-01&to=2026-01-31';

const profile = {
  name: 'Test',
  age: 40,
  heightCm: 180,
  weightKg: 80,
  level: 'intermediate',
  goal: 'hypertrophy',
  trainingDays: 2,
  sessionMinutes: 45,
  equipment: ['barbell', 'dumbbell', 'bench', 'cable', 'machine', 'pullup_bar'],
  limitations: '',
  increments: { barbell: 2.5, dumbbell: 2, machine: 5, cable: 2.5, kettlebell: 4 },
};

function link(on: boolean) {
  config.integration.token = on ? TOKEN : '';
  config.integration.nutrilogUrl = on ? fakeUrl : '';
  config.integration.nutrilogToken = on ? 'strength-to-nutrilog-token' : '';
  clearNutrilogCache();
}

beforeEach(async () => {
  config.auth.mode = 'none';
  link(false);
  nutrilogDown = false;
  days = [];
  received.length = 0;
  await call('POST', '/api/import/json', { app: 'open-strength', tables: {} });
});

/** Profile, a rule-based program and one finished workout; returns the advice per exercise. */
async function trainOnce() {
  await call('PUT', '/api/profile', profile);
  await call('POST', '/api/programs/generate', {});
  const today = (await call('GET', '/api/today')).body;
  const workout = (await call('POST', '/api/workouts', { programDayId: today.nextDay.id })).body.workout;
  for (const ex of workout.exercises) {
    for (let i = 0; i < ex.sets; i++) {
      await call('PUT', `/api/workouts/${workout.id}/sets`, { programExerciseId: ex.programExerciseId, setIndex: i, weight: ex.targetWeight, reps: ex.repMax - i, rir: 1 });
    }
  }
  const fin = (await call('POST', `/api/workouts/${workout.id}/finish`)).body;
  return { workout, outcomes: fin.summary.outcomes.map((o: any) => [o.exerciseId, o.decision, o.nextWeight, JSON.stringify(o.nextReps ?? o.repTargets ?? null)]) };
}

test('integration API: 404 without a token, 401 with a wrong one or only a session, 200 with the right one', async () => {
  assert.equal((await call('GET', WORKOUTS, undefined, bearer)).status, 404, 'no token configured: the routes do not exist');
  link(true);
  assert.equal((await call('GET', WORKOUTS)).status, 401, 'no bearer');
  assert.equal((await call('GET', WORKOUTS, undefined, { authorization: 'Bearer wrong' })).status, 401);
  assert.equal((await call('GET', WORKOUTS, undefined, { authorization: TOKEN })).status, 401, 'not a bearer');
  assert.equal((await call('GET', WORKOUTS, undefined, bearer)).status, 200);

  // A signed-in session (or a proxy header) is not enough.
  config.auth.mode = 'password';
  config.auth.password = 'pw';
  const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { password: 'pw' } });
  const cookie = login.cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  assert.equal((await call('GET', '/api/today', undefined, { cookie })).status, 200);
  assert.equal((await call('GET', WORKOUTS, undefined, { cookie })).status, 401);
  config.auth.mode = 'proxy';
  assert.equal((await call('GET', WORKOUTS, undefined, { 'x-authentik-username': 'coen' })).status, 401);
  assert.equal((await call('GET', WORKOUTS, undefined, bearer)).status, 200, 'the token works in every auth mode');
});

test('integration API: workouts by day and body weights in; no profile or weights to read', async () => {
  link(true);
  const { workout } = await trainOnce();
  // Data goes one way: Open Nutrilog reads no profile or weight history from here.
  assert.equal((await call('GET', '/api/integration/v1/profile', undefined, bearer)).status, 404);
  assert.equal((await call('GET', '/api/integration/v1/body-weights?from=2026-01-01&to=2026-12-31', undefined, bearer)).status, 404);

  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  const ws = (await call('GET', `/api/integration/v1/workouts?from=${day}&to=${day}`, undefined, bearer)).body;
  assert.equal(ws.length, 1);
  assert.equal(ws[0].id, workout.id);
  assert.equal(ws[0].date, day);
  assert.equal(ws[0].status, 'completed');
  assert.ok(ws[0].totalSets > 0 && ws[0].volumeKg > 0);
  assert.equal(typeof ws[0].durationMinutes, 'number');
  assert.equal((await call('GET', '/api/integration/v1/workouts?from=x&to=y', undefined, bearer)).status, 400);

  // Weigh-ins from Open Nutrilog are stored, become the profile weight, and are not sent back.
  received.length = 0;
  assert.equal((await call('PUT', `/api/integration/v1/body-weights/${day}`, { weightKg: 78.44 }, bearer)).status, 200);
  assert.equal((await call('GET', '/api/profile')).body.profile.weightKg, 78.4);
  assert.deepEqual((await call('GET', '/api/body-weights')).body.entries.map((e: any) => [e.date, e.weightKg]), [[day, 78.4]]);
  await call('DELETE', `/api/integration/v1/body-weights/${day}`, undefined, bearer);
  assert.deepEqual((await call('GET', '/api/body-weights')).body.entries, []);
  assert.ok(!received.some((r) => r.url.includes('body-weights')), 'nothing is echoed back');
});

test('integration API: activities logged by hand with their MET; no gym workouts and no steps', async () => {
  link(true);
  await trainOnce();
  const { types } = (await call('GET', '/api/activity-types')).body;
  const commute = types.find((t: any) => t.compendiumCode === '01011');
  await call('POST', '/api/activity-logs', { activityTypeId: commute.id, performedOn: '2026-11-20', durationMin: 40 });
  await call('PUT', '/api/steps/2026-11-20', { steps: 9000 });
  const ACTIVITIES = '/api/integration/v1/activities';
  const list = (await call('GET', `${ACTIVITIES}?from=2026-11-01&to=2027-12-31`, undefined, bearer)).body;
  assert.deepEqual(list.map(({ id, ...a }: any) => a), [{ date: '2026-11-20', name: 'Cycling, commute', category: 'cycling', minutes: 40, met: 6.8 }], 'the finished workout is in /workouts');
  assert.deepEqual((await call('GET', `${ACTIVITIES}?from=2026-11-21&to=2026-11-22`, undefined, bearer)).body, []);
  assert.equal((await call('GET', `${ACTIVITIES}?from=x&to=y`, undefined, bearer)).status, 400);
  assert.equal((await call('GET', `${ACTIVITIES}?from=2026-11-01&to=2026-11-30`)).status, 401);
  const trend = (await call('GET', '/api/integration/v1/strength-trend', undefined, bearer)).body;
  assert.deepEqual(trend, { exercises: 0, changePct: null, down: 0, up: 0 }, 'one workout is no trend');
});

test('strength trend: medians of three weeks against the four before, no deloads or bodyweight work', () => {
  const now = new Date('2026-12-01T12:00:00Z');
  const session = (daysAgo: number, e1rm: number, isDeload = false) => ({ date: new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), isDeload, e1rm });
  const falling = [session(40, 100), session(33, 102), session(26, 101), session(18, 60, true), session(12, 96), session(5, 95), session(2, 97)];
  const rising = [session(35, 50), session(28, 50), session(14, 52), session(7, 52)];
  assert.deepEqual(trendOf([falling, rising], now), { exercises: 2, changePct: -0.5, down: 1, up: 1 });
  assert.deepEqual(trendOf([falling], now), { exercises: 1, changePct: -5, down: 1, up: 0 }, 'the deload does not count');
  const tooFew = [session(30, 100), session(12, 90), session(5, 90)];
  const bodyweight = [session(35, 0), session(28, 0), session(14, 0), session(7, 0)];
  const longAgo = [session(80, 100), session(70, 100), session(14, 90), session(7, 90)];
  assert.deepEqual(trendOf([tooFew, bodyweight, longAgo, []], now), { exercises: 0, changePct: null, down: 0, up: 0 });
});

test("what is left to eat today: from Open Nutrilog's day, null without a target or a link", async () => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  days = [{ date: today, kcal: 1600, proteinG: 115, carbsG: 150, fatG: 50, targetKcal: 2222, targetProteinG: 160, isTrainingDay: true, complete: false }];
  assert.equal((await call('GET', '/api/linked/nutrition')).body.today, null, 'not linked');
  link(true);
  assert.deepEqual((await call('GET', '/api/linked/nutrition')).body.today, { kcal: 1600, proteinG: 115, targetKcal: 2222, targetProteinG: 160 });
  assert.ok(received.some((r) => r.url === `/api/integration/v1/days?from=${today}&to=${today}`));
  assert.ok(received.every((r) => r.method === 'GET'), 'only read');
  clearNutrilogCache();
  days = [{ date: today, kcal: 0, proteinG: 0, targetKcal: null, targetProteinG: null }];
  assert.equal((await call('GET', '/api/linked/nutrition')).body.today, null, 'no target yet');
  clearNutrilogCache();
  nutrilogDown = true;
  assert.equal((await call('GET', '/api/linked/nutrition')).body.today, null);
});

test("activity points for Home Assistant: its own read-only token, today's goal and the points of the week", async () => {
  const ACTIVITY = '/api/integration/v1/activity';
  const ha = { authorization: 'Bearer home-assistant-token' };
  link(true);
  config.integration.homeAssistantToken = '';
  assert.equal((await call('GET', ACTIVITY, undefined, ha)).status, 404, 'no token configured: the route does not exist');
  config.integration.homeAssistantToken = 'home-assistant-token';
  assert.equal((await call('GET', ACTIVITY)).status, 401);
  assert.equal((await call('GET', ACTIVITY, undefined, bearer)).status, 401, "Open Nutrilog's token does not work here");
  assert.equal((await call('GET', WORKOUTS, undefined, ha)).status, 401, 'and this one works nowhere else');
  assert.equal((await call('PUT', '/api/integration/v1/body-weights/2026-11-20', { weightKg: 70 }, ha)).status, 401);

  const empty = (await call('GET', ACTIVITY, undefined, ha)).body;
  assert.deepEqual([empty.points, empty.today.points, empty.goal, empty.carried, empty.remaining, empty.percent, empty.streak], [0, 0, 100, 0, 100, 0, 0]);

  // 6,000 steps today is 60 points; the finished workout adds its strength points.
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  await call('PUT', `/api/steps/${day}`, { steps: 6000 });
  await trainOnce();
  await call('PUT', '/api/activity/settings', { dailyPointsGoal: 50 });
  const { summary } = (await call('GET', '/api/activity/summary')).body;
  const a = (await call('GET', ACTIVITY, undefined, ha)).body;
  assert.equal(a.week, summary.week);
  assert.equal(a.points, summary.total);
  assert.equal(a.today.date, day);
  assert.equal(a.today.points, summary.total);
  assert.equal(a.byGroup.steps, 60);
  assert.ok(a.byGroup.strength > 0);
  assert.equal(a.remaining, 0, 'never negative');
  assert.deepEqual([a.dailyGoal, a.carried, a.goal], [50, 0, 50]);
  assert.equal(a.percent, Math.round((summary.total / 50) * 100));
  assert.equal(a.streak, 1, 'today counts once its goal is reached');
  assert.equal((await call('GET', `${ACTIVITY}?x=1`, undefined, ha)).status, 200);
});

test('linked: the weight comes from Open Nutrilog only; it can\'t be logged, removed or edited here, and nothing is sent', async () => {
  link(true);
  await call('PUT', '/api/profile', profile); // a first profile takes the weight you enter
  assert.equal((await call('GET', '/api/profile')).body.profile.weightKg, 80);
  assert.equal((await call('GET', '/api/info')).body.nutrilogLinked, true);

  const logged = await call('POST', '/api/body-weights', { weightKg: 81.2, date: '2026-11-20' });
  assert.equal(logged.status, 409);
  assert.match(logged.body.error, /comes from Open Nutrilog/);
  await call('PUT', '/api/integration/v1/body-weights/2026-11-20', { weightKg: 79.5 }, bearer);
  const id = (await call('GET', '/api/body-weights')).body.entries[0].id;
  assert.equal((await call('DELETE', `/api/body-weights/${id}`)).status, 409);

  // Editing the profile keeps the weight from Open Nutrilog.
  const saved = (await call('PUT', '/api/profile', { ...profile, weightKg: 90, name: 'Renamed' })).body.profile;
  assert.equal(saved.name, 'Renamed');
  assert.equal(saved.weightKg, 79.5);
  assert.deepEqual((await call('GET', '/api/body-weights')).body.entries.map((e: any) => e.weightKg), [79.5], 'no weigh-in of its own');
  assert.ok(!received.some((r) => r.method !== 'GET'), 'nothing is sent to Open Nutrilog');

  link(false);
  assert.equal((await call('GET', '/api/info')).body.nutrilogLinked, false);
  assert.equal((await call('POST', '/api/body-weights', { weightKg: 81 })).status, 200, 'not linked: weigh yourself here');
});

test('not linked or not reachable: the app carries on, quietly', async () => {
  let n = (await call('GET', '/api/linked/nutrition')).body;
  assert.equal(n.status, 'off');
  assert.equal(n.phase, null);
  assert.equal((await call('POST', '/api/body-weights', { weightKg: 80 })).status, 200);
  assert.equal(received.length, 0);

  link(true);
  config.integration.nutrilogUrl = 'http://127.0.0.1:9'; // nothing listens there
  const started = Date.now();
  n = (await call('GET', '/api/linked/nutrition')).body;
  assert.equal(n.status, 'unreachable');
  assert.ok(Date.now() - started < 3000, 'the timeout is short');
  await call('PUT', '/api/profile', profile);
  const coach = await call('POST', '/api/coach/messages', { content: 'How am I doing?' });
  assert.equal(coach.status, 200, 'the coach works without the nutrition facts');
  assert.doesNotMatch(coach.body.messages[1].content, /Nutrition phase/);
});

test('nutrition shows up as context: phase, deficit, protein, stall notes and a goal clash', async () => {
  link(true);
  await call('PUT', '/api/profile', profile);
  const n = (await call('GET', '/api/linked/nutrition')).body;
  assert.equal(n.status, 'ok');
  assert.equal(n.phase.phase, 'cut');
  assert.match(n.facts, /650 kcal below maintenance \(25 %\)/);
  assert.match(n.facts, /1\.3 g per kg/);
  assert.match(n.clash, /large deficit/);

  // The coach without AI shows the facts, nutrition included.
  const coach = (await call('POST', '/api/coach/messages', { content: 'How am I doing?' })).body.messages[1].content;
  assert.match(coach, /Nutrition phase \(from Open Nutrilog\): losing fat, 0\.8 % of body weight per week/);

  // In Dutch too.
  await call('PUT', '/api/profile', { ...profile, language: 'nl' });
  clearNutrilogCache();
  assert.match((await call('GET', '/api/linked/nutrition')).body.facts, /650 kcal onder onderhoud \(25 %\).*\n.*1,3 g per kg/s);
});

test('stall notes: only with a deficit over 20 % or protein under 1.6 g/kg', () => {
  const base = { phase: 'cut' as const, ratePctPerWeek: 0.5, estimatedTdee: 2600, proteinGPerKg: 2, loggedDays14d: 12 };
  const both = stallNote('Bench press', 3, { ...base, avgEnergyBalance14d: -650, avgProteinGPerKg14d: 1.3 })!;
  assert.equal(both.en, "Bench press has stalled for 3 sessions; you've averaged 25 % below maintenance and 1.3 g/kg protein over the last two weeks.");
  assert.equal(both.nl, 'Bench press staat al 3 trainingen stil; je at de afgelopen twee weken gemiddeld 25 % onder onderhoud en 1,3 g/kg eiwit.');
  assert.equal(stallNote('Squat', 3, { ...base, avgEnergyBalance14d: -300, avgProteinGPerKg14d: 2 }), null, '12 % deficit, enough protein');
  assert.match(stallNote('Squat', 3, { ...base, avgEnergyBalance14d: -300, avgProteinGPerKg14d: 1.5 })!.en, /1\.5 g\/kg protein/);
  assert.equal(stallNote('Squat', 3, { ...base, avgEnergyBalance14d: -650, avgProteinGPerKg14d: 2, loggedDays14d: 0 }), null, 'nothing logged: nothing to say');
  assert.equal(stallNote('Squat', 3, null), null);

  assert.equal(goalClash('fat_loss', { ...base, phase: 'bulk', avgEnergyBalance14d: 300, avgProteinGPerKg14d: 2 })!.en.includes('above maintenance'), true);
  assert.equal(goalClash('hypertrophy', { ...base, phase: 'maintain', avgEnergyBalance14d: 0, avgProteinGPerKg14d: 2 }), null);
});

test('the progression engine ignores nutrition: the same workout gives the same advice with and without it', async () => {
  const without = await trainOnce();
  await call('POST', '/api/import/json', { app: 'open-strength', tables: {} });
  link(true);
  phase = { ...phase, avgEnergyBalance14d: -1500, avgProteinGPerKg14d: 0.8 };
  // A huge deficit and very little protein, and the app knows it...
  await call('PUT', '/api/profile', profile);
  assert.match((await call('GET', '/api/linked/nutrition')).body.facts, /1500 kcal below/);
  const withNutrition = await trainOnce();
  // ...yet the advice for the next session is exactly the same.
  assert.ok(withNutrition.outcomes.length > 0);
  assert.deepEqual(withNutrition.outcomes, without.outcomes);
  // And the engine's module doesn't even know the link exists.
  const fs = await import('node:fs');
  const source = fs.readFileSync(new URL('../services/progression.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /nutrilog|nutrition/i);
});
