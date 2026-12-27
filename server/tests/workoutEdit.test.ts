import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './helpers.ts';

process.env.WEB_DIR = '/nonexistent';
const testDb = await startTestDb();
delete process.env.AI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { openDb, closeDb, run } = await import('../db.ts');
const { initAuth } = await import('../auth.ts');
const { buildApp } = await import('../app.ts');

await openDb(testDb.url);
await initAuth();
const app = await buildApp();
after(async () => {
  await app.close();
  await closeDb();
  await testDb.stop();
});

const call = async (method: string, url: string, payload?: unknown) => {
  const res = await app.inject({ method: method as any, url, payload: payload as any });
  return { status: res.statusCode, body: res.json() };
};

const profile = {
  age: 35, heightCm: 180, weightKg: 80, level: 'intermediate', goal: 'hypertrophy', trainingDays: 1, sessionMinutes: 60, supersets: false,
  equipment: ['barbell', 'dumbbell', 'bench', 'cable', 'machine', 'pullup_bar'], limitations: '',
};
await call('PUT', '/api/profile', profile);

const program = async () => (await call('GET', '/api/programs/active')).body.program;
const newProgram = async () => {
  await call('POST', '/api/programs/generate', {});
  return program();
};
const slot = async (i: number) => (await program()).days[0].exercises[i];
const sets = (weight: number, reps: number[]) => reps.map((r) => ({ weight, reps: r, rir: null, completed: true }));

/** A finished workout of an hour, `daysAgo` days back, with the given reps per exercise (by position) at its target. */
async function train(daysAgo: number, repsPerExercise: Record<number, number[]>) {
  const { workout } = (await call('POST', '/api/workouts', { programDayId: (await program()).days[0].id })).body;
  for (const [i, reps] of Object.entries(repsPerExercise)) {
    const ex = workout.exercises[Number(i)];
    for (const [setIndex, r] of reps.entries())
      await call('PUT', `/api/workouts/${workout.id}/sets`, { programExerciseId: ex.programExerciseId, setIndex, weight: ex.targetWeight, reps: r });
  }
  await call('POST', `/api/workouts/${workout.id}/finish`);
  const finished = new Date(Date.now() - daysAgo * 86_400_000);
  const started = new Date(finished.getTime() - 3_600_000);
  await run('UPDATE workouts SET started_at = $1, finished_at = $2 WHERE id = $3', [started.toISOString(), finished.toISOString(), workout.id]);
  return { id: workout.id as number, exercises: workout.exercises, startedAt: started.toISOString(), finishedAt: finished.toISOString() };
}
const edit = (id: number, body: unknown) => call('PUT', `/api/workouts/${id}`, body);
const outcome = async (id: number, peId: number) => (await call('GET', `/api/workouts/${id}/summary`)).body.summary.outcomes.find((o: any) => o.programExerciseId === peId);

test('correcting sets recalculates the advice and the target; a removed exercise goes back to the old weight', async () => {
  await newProgram();
  const w = await train(10, { 0: [12, 12, 12] });
  const ex = w.exercises[0];
  assert.equal((await slot(0)).target.weight, ex.targetWeight + ex.increment);

  const res = await edit(w.id, { exercises: [{ programExerciseId: ex.programExerciseId, sets: sets(ex.targetWeight, [12, 11, 10]) }] });
  assert.equal(res.status, 200);
  assert.equal(res.body.summary.outcomes[0].decision, 'hold');
  const target = (await slot(0)).target;
  assert.equal(target.weight, ex.targetWeight);
  assert.deepEqual(target.repTargets, [12, 12, 11]);
  assert.equal((await call('GET', '/api/stats')).body.totals.volumeKg, Math.round(ex.targetWeight * 33));

  // Removing the exercise, and filling in one that was not logged.
  const second = w.exercises[1];
  await edit(w.id, { exercises: [{ programExerciseId: ex.programExerciseId, sets: [] }, { programExerciseId: second.programExerciseId, sets: sets(second.targetWeight, [12, 12, 12]) }] });
  assert.equal(await outcome(w.id, ex.programExerciseId), undefined);
  assert.equal((await slot(0)).target.weight, ex.targetWeight);
  assert.equal((await slot(0)).target.decision, 'start');
  assert.equal((await slot(1)).target.weight, second.targetWeight + second.increment);
});

test('an older workout: the next session is judged again, what it prescribed stays', async () => {
  await newProgram();
  const before = await slot(2);
  const first = await train(8, { 2: [before.repMax, before.repMax, before.repMin - 1] });
  const second = await train(6, { 2: [before.repMax, before.repMax, before.repMin - 1] });
  const pe = before.id;
  assert.equal((await outcome(second.id, pe)).decision, 'decrease', 'twice in a row below the minimum');
  const prescribed = (await outcome(second.id, pe)).fromWeight;

  // The first time was a typo: that session was fine, so the second is a first miss.
  const weight = first.exercises[2].targetWeight;
  await edit(first.id, { exercises: [{ programExerciseId: pe, sets: sets(weight, [before.repMax, before.repMax, before.repMin]) }] });
  const after = await outcome(second.id, pe);
  assert.equal(after.decision, 'hold');
  assert.equal(after.fromWeight, prescribed);
  assert.equal((await slot(2)).target.weight, weight, 'the current target follows');
  assert.equal((await slot(2)).target.reason, after.reason);

  // A weight set by hand since then is not touched.
  await call('PUT', `/api/program-exercises/${pe}/weight`, { weight: 77 });
  await edit(second.id, { exercises: [{ programExerciseId: pe, sets: sets(weight, [before.repMax, before.repMax, before.repMax]) }] });
  assert.equal((await outcome(second.id, pe)).decision, 'increase');
  assert.equal((await slot(2)).target.weight, 77);
});

test('a new program that took its weights from the workout follows the correction', async () => {
  await newProgram();
  const w = await train(4, { 0: [12, 12, 12] });
  const ex = w.exercises[0];
  await newProgram();
  assert.equal((await slot(0)).target.weight, ex.targetWeight + ex.increment);
  await edit(w.id, { exercises: [{ programExerciseId: ex.programExerciseId, sets: sets(ex.targetWeight, [10, 10, 10]) }] });
  const target = (await slot(0)).target;
  assert.equal(target.weight, ex.targetWeight);
  assert.match(target.reason, /^Carried over/);
});

test('an exercise swapped since then keeps its own name and history', async () => {
  await newProgram();
  const w = await train(3, { 1: [10, 10, 10] });
  const ex = w.exercises[1];
  const alt = (await call('GET', `/api/program-exercises/${ex.programExerciseId}/alternatives`)).body.alternatives[0];
  await call('POST', `/api/program-exercises/${ex.programExerciseId}/replace`, { exerciseId: alt.id });
  const swapped = (await slot(1)).target;

  const reloaded = (await call('GET', `/api/workouts/${w.id}`)).body.workout.exercises[1];
  assert.equal(reloaded.exerciseId, ex.exerciseId);
  await edit(w.id, { exercises: [{ programExerciseId: ex.programExerciseId, sets: sets(ex.targetWeight, [12, 12, 12]) }] });
  assert.equal((await outcome(w.id, ex.programExerciseId)).exerciseId, ex.exerciseId);
  assert.deepEqual((await slot(1)).target, swapped, 'the new exercise is not affected');
});

test('times: the linked activity follows, once; a workout never moves past another one', async () => {
  await newProgram();
  const w = await train(2, { 0: [10, 10, 10] });
  const later = await train(1, { 0: [10, 10, 10] });
  const entries = async () => {
    const { rows } = await (await import('../db.ts')).getPool().query('SELECT * FROM activity_logs WHERE workout_session_id = $1', [w.id]);
    return rows;
  };
  const start = new Date(Date.parse(w.finishedAt) - 30 * 60_000).toISOString();
  assert.equal((await edit(w.id, { startedAt: start })).status, 200);
  assert.equal((await entries()).length, 1);
  assert.equal((await entries())[0].duration_min, 30);
  assert.equal((await call('GET', `/api/workouts/${w.id}/summary`)).body.summary.durationMinutes, 30);

  assert.equal((await edit(w.id, { finishedAt: start })).status, 400, 'end before start');
  assert.equal((await edit(later.id, { finishedAt: new Date(Date.now() + 3_600_000).toISOString() })).status, 400, 'in the future');
  const past = new Date(Date.parse(later.finishedAt) + 60_000).toISOString();
  assert.equal((await edit(w.id, { startedAt: later.startedAt, finishedAt: past })).status, 400, 'past the next workout');

  // A deleted entry stays deleted.
  await call('DELETE', `/api/activity-logs/${(await entries())[0].id}`);
  assert.equal((await edit(w.id, { startedAt: w.startedAt })).status, 200);
  assert.equal((await entries()).length, 0);
});

test('only finished workouts, and only their own exercises', async () => {
  const { workout } = (await call('POST', '/api/workouts', { programDayId: (await program()).days[0].id })).body;
  assert.equal((await edit(workout.id, { exercises: [] })).status, 409);
  await call('POST', `/api/workouts/${workout.id}/finish`);
  assert.equal((await edit(workout.id, { exercises: [{ programExerciseId: 999_999, sets: [] }] })).status, 400);
  assert.equal((await edit(999_999, { exercises: [] })).status, 404);
});
