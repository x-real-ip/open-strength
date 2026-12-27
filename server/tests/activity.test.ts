import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './helpers.ts';
import { addDays, getWeekRange, localDate, weekGoals } from '../../shared/activityPoints.ts';

process.env.WEB_DIR = '/nonexistent';
const testDb = await startTestDb();
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { openDb, closeDb, migrate, run, all, getPool, COMPENDIUM_2024_SEED } = await import('../db.ts');
const { initAuth } = await import('../auth.ts');
const { buildApp } = await import('../app.ts');
const { activityFacts } = await import('../services/activity.ts');

await openDb(testDb.url);
await initAuth();
const app = await buildApp();

const call = async (method: string, url: string, payload?: unknown) => {
  const res = await app.inject({ method: method as any, url, payload: payload as any });
  const body = res.headers['content-type']?.toString().includes('json') ? res.json() : res.body;
  return { status: res.statusCode, body };
};

after(async () => {
  await app.close();
  await closeDb();
  await testDb.stop();
});

const profile = {
  name: 'Test',
  age: 35,
  heightCm: 182,
  weightKg: 80,
  level: 'intermediate',
  goal: 'hypertrophy',
  trainingDays: 3,
  sessionMinutes: 60,
  equipment: ['barbell', 'dumbbell', 'bench', 'cable', 'machine', 'pullup_bar'],
  limitations: '',
  increments: { barbell: 2.5, dumbbell: 2, machine: 5, cable: 2.5, kettlebell: 4 },
};
assert.equal((await call('PUT', '/api/profile', profile)).status, 200);

const types = (await call('GET', '/api/activity-types')).body.types as any[];
const byCode = (code: string) => types.find((t) => t.compendiumCode === code);
const today = localDate();
const thisWeek = getWeekRange(today);

test('the Compendium list is seeded exactly; the seed and migrations are idempotent', async () => {
  assert.equal(types.length, 33);
  assert.deepEqual(
    { met: byCode('02055').met, category: byCode('02055').category, source: byCode('02055').source },
    { met: 5.8, category: 'strength', source: 'compendium_2024' },
  );
  assert.equal(byCode('17160').met, 3.5);
  assert.equal(byCode('01011').met, 6.8);
  assert.equal(byCode('12090').met, 12);
  assert.equal(byCode('02175').category, 'mobility');

  const again = await migrate();
  assert.equal(again.from, again.to);
  await run(COMPENDIUM_2024_SEED);
  assert.equal((await all('SELECT id FROM activity_types')).length, 33, 'the seed upserts, it never duplicates');
});

test('activity types: custom ones can be added and changed, Compendium ones are read-only', async () => {
  for (const met of [0.5, 25]) assert.equal((await call('POST', '/api/activity-types', { name: 'Padel', category: 'other', met })).status, 400, `MET ${met}`);
  assert.equal((await call('POST', '/api/activity-types', { name: '', category: 'other', met: 6 })).status, 400);
  assert.equal((await call('POST', '/api/activity-types', { name: 'Padel', category: 'dancing', met: 6 })).status, 400);

  const created = await call('POST', '/api/activity-types', { name: 'Padel', category: 'other', met: 6.04 });
  assert.equal(created.status, 200);
  assert.deepEqual({ ...created.body.type, id: 0 }, { id: 0, compendiumCode: null, name: 'Padel', category: 'other', met: 6, source: 'custom', isActive: true, sortOrder: 1, lastUsedOn: null });

  const patched = await call('PATCH', `/api/activity-types/${created.body.type.id}`, { met: 7.3 });
  assert.equal(patched.body.type.met, 7.3);
  assert.equal((await call('PATCH', `/api/activity-types/${byCode('02055').id}`, { met: 9 })).status, 403);
  assert.equal((await call('PATCH', '/api/activity-types/99999', { met: 9 })).status, 404);

  // The seed never overwrites the user's own types.
  await run(COMPENDIUM_2024_SEED);
  assert.equal((await call('GET', '/api/activity-types')).body.types.find((t: any) => t.name === 'Padel').met, 7.3);

  // Switched off: hidden from the picker, still listed with ?all=true.
  await call('PATCH', `/api/activity-types/${created.body.type.id}`, { isActive: false });
  assert.equal((await call('GET', '/api/activity-types')).body.types.some((t: any) => t.name === 'Padel'), false);
  assert.equal((await call('GET', '/api/activity-types?all=true')).body.types.some((t: any) => t.name === 'Padel'), true);
});

test('activity logs: points and kcal on save, validation, editing, deleting, offline resends', async () => {
  const base = { activityTypeId: byCode('02055').id, performedOn: today, durationMin: 30 };
  assert.equal((await call('POST', '/api/activity-logs', { ...base, durationMin: 0 })).status, 400, 'minutes must be > 0');
  assert.equal((await call('POST', '/api/activity-logs', { ...base, durationMin: 12.5 })).status, 400);
  assert.equal((await call('POST', '/api/activity-logs', { ...base, performedOn: '2026-02-30' })).status, 400);
  assert.equal((await call('POST', '/api/activity-logs', { ...base, activityTypeId: 99999 })).status, 400);

  const created = await call('POST', '/api/activity-logs', { ...base, clientId: 'device-uuid-0001' });
  assert.equal(created.status, 200);
  const entry = created.body.entry;
  assert.equal(entry.points, 50);
  assert.equal(entry.kcal, 244, '30 min at 5.8 MET at 80 kg');
  assert.equal(entry.metSnapshot, 5.8);
  assert.equal(entry.source, 'manual');

  // The offline queue sending the same entry again stores it once.
  const resent = await call('POST', '/api/activity-logs', { ...base, durationMin: 45, clientId: 'device-uuid-0001' });
  assert.equal(resent.body.entry.id, entry.id);
  assert.equal(resent.body.entry.durationMin, 30);

  const edited = await call('PATCH', `/api/activity-logs/${entry.id}`, { durationMin: 60, note: 'long one' });
  assert.equal(edited.body.entry.points, 99);
  assert.equal(edited.body.entry.note, 'long one');
  const retyped = await call('PATCH', `/api/activity-logs/${entry.id}`, { activityTypeId: byCode('01011').id });
  assert.equal(retyped.body.entry.points, 117, '60 min cycling commute');
  assert.equal(retyped.body.entry.category, 'cycling');
  assert.equal((await call('PATCH', `/api/activity-logs/${entry.id}`, { durationMin: -1 })).status, 400);
  assert.equal((await call('PATCH', '/api/activity-logs/99999', { durationMin: 10 })).status, 404);

  const listed = await call('GET', `/api/activity-logs?week=${thisWeek.week}`);
  assert.deepEqual(listed.body.entries.map((e: any) => e.id), [entry.id]);
  assert.equal((await call('GET', '/api/activity-logs?week=2026-W60')).status, 400);
  assert.equal((await call('GET', '/api/activity-logs?week=2020-W01')).body.entries.length, 0);

  assert.equal((await call('DELETE', `/api/activity-logs/${entry.id}`)).status, 200);
  assert.equal((await call('DELETE', `/api/activity-logs/${entry.id}`)).status, 404);
});

test('a changed custom MET leaves logged history as it was', async () => {
  const custom = (await call('POST', '/api/activity-types', { name: 'Climbing', category: 'other', met: 7 })).body.type;
  const logged = (await call('POST', '/api/activity-logs', { activityTypeId: custom.id, performedOn: today, durationMin: 35 })).body.entry;
  assert.equal(logged.points, 70);
  await call('PATCH', `/api/activity-types/${custom.id}`, { met: 3.5 });
  const after = (await call('PATCH', `/api/activity-logs/${logged.id}`, { note: 'still 70' })).body.entry;
  assert.equal(after.metSnapshot, 7);
  assert.equal(after.points, 70);
  await call('DELETE', `/api/activity-logs/${logged.id}`);
});

test('shortcuts: the activity + duration pairs logged by hand last, newest first, without gym workouts', async () => {
  const log = async (code: string, durationMin: number) =>
    (await call('POST', '/api/activity-logs', { activityTypeId: byCode(code).id, performedOn: today, durationMin })).body.entry.id as number;
  const ids = [await log('01011', 30), await log('17160', 45), await log('01011', 60), await log('01011', 30)];
  const custom = (await call('POST', '/api/activity-types', { name: 'Hidden later', category: 'other', met: 4 })).body.type;
  const hiddenId = (await call('POST', '/api/activity-logs', { activityTypeId: custom.id, performedOn: today, durationMin: 20 })).body.entry.id;
  await call('PATCH', `/api/activity-types/${custom.id}`, { isActive: false });

  const { shortcuts } = (await call('GET', '/api/activity/shortcuts')).body;
  assert.deepEqual(shortcuts, [
    { activityTypeId: byCode('01011').id, durationMin: 30 },
    { activityTypeId: byCode('01011').id, durationMin: 60 },
    { activityTypeId: byCode('17160').id, durationMin: 45 },
  ]);
  for (const id of [...ids, hiddenId]) await call('DELETE', `/api/activity-logs/${id}`);
});

test('steps: one total per day that replaces the last; 10,000 steps are 100 points', async () => {
  assert.deepEqual((await call('PUT', `/api/steps/${today}`, { steps: 10_000 })).body.steps, { date: today, steps: 10_000, points: 100, source: 'manual' });
  assert.equal((await call('PUT', `/api/steps/${today}`, { steps: 8_040 })).body.steps.points, 80);
  assert.equal((await call('PUT', '/api/steps/not-a-date', { steps: 100 })).status, 400);
  assert.equal((await call('PUT', `/api/steps/${today}`, { steps: -1 })).status, 400);
  assert.equal((await call('PUT', `/api/steps/${today}`, { steps: 1.5 })).status, 400);

  const summary = (await call('GET', '/api/activity/summary')).body.summary;
  assert.deepEqual(summary.steps, [{ date: today, steps: 8_040, points: 80, source: 'manual' }]);
  assert.equal(summary.byGroup.steps, 80);

  await call('PUT', `/api/steps/${today}`, { steps: 0 });
  assert.equal((await call('GET', '/api/activity/summary')).body.summary.steps.length, 0, 'zero clears the day');
});

test('week summary and 12-week history add up stored points against the goal', async () => {
  const monday = thisWeek.start;
  const walk = (await call('POST', '/api/activity-logs', { activityTypeId: byCode('17160').id, performedOn: monday, durationMin: 100 })).body.entry;
  await call('PUT', `/api/steps/${monday}`, { steps: 10_000 });
  const lastWeek = getWeekRange(new Date(Date.parse(`${monday}T12:00:00Z`) - 7 * 86_400_000));
  await call('POST', '/api/activity-logs', { activityTypeId: byCode('02054').id, performedOn: lastWeek.end, durationMin: 30 });

  const res = await call('GET', `/api/activity/summary?week=${thisWeek.week}`);
  assert.equal(res.status, 200);
  const s = res.body.summary;
  assert.equal(s.total, 200);
  assert.deepEqual(s.byGroup, { steps: 100, cardio: 100, strength: 0, other: 0 });
  assert.equal(s.days.length, 7);
  assert.equal(s.days[0].date, monday);
  assert.equal(s.days[0].total, 200);
  assert.equal(s.bodyWeightKg, 80);
  assert.equal((await call('GET', '/api/activity/summary?week=bad')).status, 400);

  const history = await call('GET', '/api/activity/history?weeks=12');
  assert.equal(history.body.weeks.length, 12);
  assert.deepEqual(history.body.weeks.at(-1), { week: thisWeek.week, start: monday, points: 200 });
  assert.equal(history.body.weeks.at(-2).points, 30);
  assert.equal((await call('GET', '/api/activity/history?weeks=0')).status, 400);

  // The coach gets the computed numbers, in the profile's language.
  const facts = await activityFacts('en');
  assert.match(facts!, /This week \(\S+\) 200 points \(steps 100, cardio 100\)/);
  assert.match(facts!, /of today's goal 100 \(daily goal 100\)/);
  assert.match(facts!, new RegExp(`${lastWeek.week} 30`));
  // Without AI the coach answers with the facts; movement comes before the gym.
  const answer = (await call('POST', '/api/coach/messages', { content: 'How is my week?' })).body.messages[1].content as string;
  assert.ok(answer.indexOf('Activity points') < answer.indexOf('Completed workouts'), 'activity points are the first fact');
  await call('DELETE', '/api/coach/messages');

  await call('DELETE', `/api/activity-logs/${walk.id}`);
  await call('PUT', `/api/steps/${monday}`, { steps: 0 });
});

const setGoals = (dailyGoals: { from: string; points: number }[]) => run("UPDATE settings SET value = (value::jsonb || $1::jsonb)::text WHERE key = 'activity'", [JSON.stringify({ dailyGoals })]);
const goalToday = async () => {
  const summary = (await call('GET', '/api/activity/summary')).body.summary;
  const { days, streak } = weekGoals(summary, today);
  return { ...days.at(-1)!, streak };
};

test('daily goal: what earlier days were short or had extra carries over, also from before this week', async () => {
  const ago = (n: number) => addDays(today, -n);
  await run('DELETE FROM activity_logs');
  await setGoals([{ from: ago(10), points: 100 }]);
  await call('PUT', `/api/steps/${ago(12)}`, { steps: 90_000 }); // before the goal started: does not count
  for (let n = 10; n >= 1; n--) await call('PUT', `/api/steps/${ago(n)}`, { steps: 10_000 });
  assert.deepEqual([(await goalToday()).goal, (await goalToday()).streak], [100, 10]);

  await call('PUT', `/api/steps/${ago(9)}`, { steps: 7_000 });
  assert.deepEqual([(await goalToday()).carried, (await goalToday()).goal, (await goalToday()).streak], [30, 130, 0], '30 short nine days ago is still open');
  await call('PUT', `/api/steps/${ago(1)}`, { steps: 18_000 });
  assert.deepEqual([(await goalToday()).carried, (await goalToday()).goal, (await goalToday()).streak], [-50, 50, 1], 'yesterday made up for it, with 50 extra');
  assert.match((await activityFacts('en'))!, /0 of today's goal 50 \(daily goal 100, minus 50 extra from earlier days\).*reached 1 day\(s\) in a row/);
  assert.match((await activityFacts('nl'))!, /0 van het dagdoel 50 \(basis 100, min 50 over van eerdere dagen\)/);

  // An earlier week shows its own days.
  const past = (await call('GET', `/api/activity/summary?week=${getWeekRange(ago(10)).week}`)).body.summary;
  const first = weekGoals(past, today).days[0];
  assert.deepEqual([first.date, first.goal, first.carried], [ago(10), 100, 0]);

  // A new goal counts from today; the days before keep theirs.
  assert.equal((await call('PUT', '/api/activity/settings', { dailyPointsGoal: 120 })).status, 200);
  assert.deepEqual([(await goalToday()).base, (await goalToday()).goal], [120, 70]);

  // Nothing logged before the first activity: a new user is not behind for the days before they began.
  for (const n of [12, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]) await call('PUT', `/api/steps/${ago(n)}`, { steps: 0 });
  await setGoals([{ from: today, points: 100 }]);
  assert.deepEqual([(await goalToday()).goal, (await goalToday()).streak], [100, 0]);
});

test('migration 12 turns a weekly goal into a seventh per day, counting from today', async () => {
  const [{ value: before }] = await all<{ value: string }>("SELECT value FROM settings WHERE key = 'activity'");
  const weekly = { ...JSON.parse(before), weeklyPointsGoal: 800, reminderTime: '21:00' };
  delete weekly.dailyGoals;
  for (const [stored, points] of [[weekly, 114], [{}, 100]] as const) {
    await run("UPDATE settings SET value = $1 WHERE key = 'activity'", [JSON.stringify(stored)]);
    await run('DELETE FROM schema_migrations WHERE version >= 12');
    await migrate();
    const [{ value }] = await all<{ value: string }>("SELECT value FROM settings WHERE key = 'activity'");
    const after = JSON.parse(value);
    assert.deepEqual(after.dailyGoals, [{ from: today, points }]);
    assert.equal(after.weeklyPointsGoal, undefined);
    assert.equal(after.reminderTime, 'reminderTime' in stored ? '21:00' : undefined, 'the other settings stay');
  }
  await run("UPDATE settings SET value = $1 WHERE key = 'activity'", [before]);
});

test('settings: daily goal and the activity a gym workout counts as', async () => {
  assert.deepEqual((await call('GET', '/api/activity/settings')).body, {
    dailyPointsGoal: 100,
    defaultWorkoutActivityTypeId: byCode('02055').id,
    reminder: true,
    reminderTime: '20:00',
    goalPush: true,
  });
  assert.equal((await call('PUT', '/api/activity/settings', { dailyPointsGoal: 0 })).status, 400);
  assert.equal((await call('PUT', '/api/activity/settings', { defaultWorkoutActivityTypeId: 99999 })).status, 400);
  const saved = await call('PUT', '/api/activity/settings', { dailyPointsGoal: 120 });
  assert.equal(saved.body.dailyPointsGoal, 120);
  await call('PUT', '/api/activity/settings', { dailyPointsGoal: 100 });
});

async function finishedWorkout(minutes: number) {
  const gen = await call('POST', '/api/programs/generate', {});
  const dayId = gen.body.program?.days[0].id ?? (await call('GET', '/api/today')).body.nextDay.id;
  const workout = (await call('POST', '/api/workouts', { programDayId: dayId })).body.workout;
  await getPool().query('UPDATE workouts SET started_at = now() - make_interval(mins => $2) WHERE id = $1', [workout.id, minutes]);
  assert.equal((await call('POST', `/api/workouts/${workout.id}/finish`)).status, 200);
  return workout.id as number;
}

const workoutEntries = async () => (await call('GET', '/api/activity/summary')).body.summary.entries.filter((e: any) => e.source === 'workout');

test('a finished workout logs one linked activity; discarding the workout removes it', async () => {
  const id = await finishedWorkout(52);
  let entries = await workoutEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].workoutSessionId, id);
  assert.equal(entries[0].durationMin, 52);
  assert.equal(entries[0].activityTypeId, byCode('02055').id);
  assert.equal(entries[0].points, 86, '52 min at 5.8 MET');
  assert.equal(entries[0].performedOn, localDate(), 'the Amsterdam date of the start');

  // Finishing twice gives one entry.
  assert.equal((await call('POST', `/api/workouts/${id}/finish`)).status, 200);
  assert.equal((await workoutEntries()).length, 1);

  // Forgot to stop: the duration can be fixed by hand, and stays fixed.
  const fixed = await call('PATCH', `/api/activity-logs/${entries[0].id}`, { durationMin: 45 });
  assert.equal(fixed.body.entry.durationOverridden, true);
  assert.equal(fixed.body.entry.points, 75);
  const { syncWorkoutActivity } = await import('../services/activity.ts');
  await syncWorkoutActivity(id, getPool());
  entries = await workoutEntries();
  assert.equal(entries[0].durationMin, 45);

  assert.equal((await call('DELETE', `/api/workouts/${id}`)).status, 200);
  assert.equal((await workoutEntries()).length, 0);
});

test('workout duration is clamped, and the chosen default activity is used', async () => {
  await call('PUT', '/api/activity/settings', { defaultWorkoutActivityTypeId: byCode('02054').id });
  const long = await finishedWorkout(600);
  const [entry] = await workoutEntries();
  assert.equal(entry.durationMin, 180);
  assert.equal(entry.activityTypeId, byCode('02054').id);
  assert.equal(entry.points, 180);
  await call('DELETE', `/api/workouts/${long}`);

  await call('PUT', '/api/activity/settings', { defaultWorkoutActivityTypeId: byCode('02055').id });
  const short = await finishedWorkout(0);
  assert.equal((await workoutEntries())[0].durationMin, 5);
  await call('DELETE', `/api/workouts/${short}`);
});

test('export and import keep activities; an older export gets the Compendium list back', async () => {
  await call('POST', '/api/activity-logs', { activityTypeId: byCode('12050').id, performedOn: today, durationMin: 20 });
  await call('PUT', `/api/steps/${today}`, { steps: 4_321 });
  const exported = (await call('GET', '/api/export/json')).body;
  assert.ok(exported.tables.activity_types.length >= 33);

  assert.equal((await call('POST', '/api/import/json', exported)).status, 200);
  let s = (await call('GET', '/api/activity/summary')).body.summary;
  assert.equal(s.entries.find((e: any) => e.durationMin === 20)?.points, 53);
  assert.equal(s.steps[0].steps, 4_321);

  const older = { ...exported, tables: { ...exported.tables } };
  delete older.tables.activity_types;
  delete older.tables.activity_logs;
  delete older.tables.daily_steps;
  assert.equal((await call('POST', '/api/import/json', older)).status, 200);
  assert.equal((await call('GET', '/api/activity-types')).body.types.filter((t: any) => t.source === 'compendium_2024').length, 33);
  s = (await call('GET', '/api/activity/summary')).body.summary;
  assert.equal(s.total, 0);
});
