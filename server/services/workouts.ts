import { z } from 'zod';
import type { Decision, ExerciseOutcome, Profile, Program, ProgramExercise, TodayResponse, Workout, WorkoutExercise, WorkoutSummary } from '../../shared/types.ts';
import { getWeekRange, TIME_ZONE } from '../../shared/activityPoints.ts';
import { all, nowIso, one, run, tx, type Queryable } from '../db.ts';
import { encode, formatKg, langOf, pick, loc, UserError, type Localized } from '../i18n.ts';
import { exerciseName, getExercise, localizeExercise } from './exercises.ts';
import { evaluateProgression, type SetResult } from './progression.ts';
import { syncWorkoutActivity } from './activity.ts';
import { activeProgramId, applyOrder, lastSessionSets, loadProgram, reorderDay } from './programs.ts';
import { detectStalls } from './stats.ts';
import { e1rm, floorToStep, incrementFor } from './weights.ts';

type Row = Record<string, any>;

export const workoutNotFound = () => new UserError(404, 'Workout not found', 'Training niet gevonden');

export function deloadPrescription(sets: number, weight: number, increment: number) {
  return { sets: Math.max(1, Math.round(sets * 0.6)), weight: increment > 0 ? floorToStep(weight * 0.9, increment) : weight };
}

const DELOAD_REASON = loc(
  'Deload: fewer sets at about 90% of your working weight to recover. Progression continues in the next block.',
  'Deload: minder sets op ongeveer 90% van je werkgewicht om te herstellen. In het volgende blok gaat de progressie weer verder.',
);

/** The next workout falls in the deload round: the block's last `days` workouts when the deload is the last round. */
function nextIsDeload(program: Program): boolean {
  if (program.isComplete || program.deloadFrom === null) return false;
  return program.workoutNumber >= program.deloadFrom && program.workoutNumber < program.deloadFrom + program.days.length;
}

export async function getToday(profile: Profile | null): Promise<TodayResponse> {
  const pid = await activeProgramId();
  const program = pid ? await loadProgram(pid, profile) : null;
  const inProgress = await one<{ id: number }>("SELECT id FROM workouts WHERE status = 'in_progress' ORDER BY id DESC LIMIT 1");
  const last = await one("SELECT id, day_name, finished_at FROM workouts WHERE status = 'completed' ORDER BY finished_at DESC LIMIT 1");

  const nextDay = program?.days[program.nextDayIndex] ?? null;

  const thisWeek = (await one<{ n: number }>(
    "SELECT count(*)::int AS n FROM workouts WHERE status = 'completed' AND (finished_at AT TIME ZONE $2)::date >= $1::date",
    [getWeekRange().start, TIME_ZONE],
  ))!.n;

  return {
    hasProfile: Boolean(profile),
    program: program
      ? {
          id: program.id,
          name: program.name,
          rounds: program.rounds,
          deloadRound: program.deloadRound,
          totalWorkouts: program.totalWorkouts,
          workoutNumber: program.workoutNumber,
          deloadFrom: program.deloadFrom,
          isComplete: program.isComplete,
          completedWorkouts: program.completedWorkouts,
        }
      : null,
    nextDay,
    isDeload: Boolean(program && nextIsDeload(program)),
    inProgressWorkoutId: inProgress?.id ?? null,
    lastWorkout: last ? { id: last.id, dayName: pick(last.day_name, langOf(profile)), finishedAt: last.finished_at } : null,
    workoutsThisWeek: thisWeek,
    stalled: await detectStalls(),
  };
}

export async function startWorkout(programDayId: number, profile: Profile | null): Promise<number> {
  const existing = await one<{ id: number }>("SELECT id FROM workouts WHERE status = 'in_progress' ORDER BY id DESC LIMIT 1");
  if (existing) return existing.id;
  const day = await one('SELECT pd.*, p.id AS pid FROM program_days pd JOIN programs p ON p.id = pd.program_id WHERE pd.id = $1', [programDayId]);
  if (!day) throw new UserError(404, 'Training day not found', 'Trainingsdag niet gevonden');
  const program = (await loadProgram(day.pid, profile))!;
  const round = Math.ceil(program.workoutNumber / Math.max(1, program.days.length));
  return tx(async (c) => {
    // One at a time: a double tap on "Start" must not leave a second running workout behind.
    await run("SELECT pg_advisory_xact_lock(hashtext('start_workout'))", [], c);
    const running = await one<{ id: number }>("SELECT id FROM workouts WHERE status = 'in_progress' ORDER BY id DESC LIMIT 1", [], c);
    if (running) return running.id;
    const row = await one<{ id: number }>(
      'INSERT INTO workouts (program_id, program_day_id, day_name, round, is_deload, status, started_at) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id',
      [day.pid, programDayId, day.name, round, nextIsDeload(program), 'in_progress', nowIso()],
      c,
    );
    return row!.id;
  });
}

/** The same slot in the program with another exercise in it. */
function asExercise(slot: ProgramExercise, exerciseId: string, profile: Profile | null): ProgramExercise {
  const known = getExercise(exerciseId);
  if (!known) return { ...slot, exerciseId, name: exerciseId };
  const { name, primary, loadType, weightNote } = localizeExercise(known, langOf(profile));
  return { ...slot, exerciseId, name, primary, loadType, weightNote, notes: '', increment: profile ? incrementFor(loadType, profile.increments) : 0 };
}

/** What the program prescribed for an exercise at the time of a finished workout in which it was not done. */
async function prescribedThen(programId: number, workoutId: number, pe: ProgramExercise): Promise<number | null> {
  const row = await one<{ weight: number }>(
    `SELECT CASE WHEN w.id < $2 THEN o.next_weight ELSE o.from_weight END AS weight
     FROM workout_outcomes o JOIN workouts w ON w.id = o.workout_id JOIN program_exercises x ON x.id = o.program_exercise_id
     WHERE w.program_id = $1 AND w.id <> $2 AND w.status = 'completed' AND NOT w.is_deload AND o.exercise_id = $3 AND x.rep_min = $4 AND x.rep_max = $5
     ORDER BY w.id < $2 DESC, abs(w.id - $2) LIMIT 1`,
    [programId, workoutId, pe.exerciseId, pe.repMin, pe.repMax],
  );
  return row?.weight ?? null;
}

/** The workout's own order when it has one that still fits the day, otherwise the program's. */
function ordered(exercises: ProgramExercise[], order: number[] | null): ProgramExercise[] {
  if (!order) return exercises;
  try {
    return applyOrder(exercises, order);
  } catch {
    return exercises;
  }
}

/** Changes the order for this workout, and with `program` also for the next times. Logged sets stay with their exercise. */
export async function reorderWorkout(id: number, order: number[], program: boolean): Promise<void> {
  const w = await one<{ status: string; program_day_id: number }>('SELECT status, program_day_id FROM workouts WHERE id = $1', [id]);
  if (!w) throw workoutNotFound();
  if (w.status !== 'in_progress') throw new UserError(409, 'This workout is already finished', 'Deze training is al afgerond');
  const exercises = await all<{ id: number; superset: string | null }>('SELECT id, superset FROM program_exercises WHERE program_day_id = $1', [w.program_day_id]);
  applyOrder(exercises, order);
  if (program) await reorderDay(w.program_day_id, order);
  await run('UPDATE workouts SET exercise_order = $1 WHERE id = $2', [JSON.stringify(order), id]);
}

export async function getWorkout(id: number, profile: Profile | null): Promise<Workout> {
  const w = await one('SELECT * FROM workouts WHERE id = $1', [id]);
  if (!w) throw workoutNotFound();
  const program = await loadProgram(w.program_id, profile);
  const day = program?.days.find((d) => d.id === w.program_day_id);
  const logged = await all('SELECT * FROM workout_sets WHERE workout_id = $1 ORDER BY set_index', [id]);
  const outcomes = new Map((await all('SELECT * FROM workout_outcomes WHERE workout_id = $1', [id])).map((o) => [o.program_exercise_id, o]));
  const isDeload: boolean = w.is_deload;

  const exercises: WorkoutExercise[] = [];
  for (const planned of ordered(day?.exercises ?? [], w.exercise_order)) {
    // A finished workout keeps the exercise that was done, also when it was swapped in the program since.
    const doneId = w.status === 'completed' ? (logged.find((s) => s.program_exercise_id === planned.id) ?? outcomes.get(planned.id))?.exercise_id : undefined;
    const pe = doneId && doneId !== planned.exerciseId ? asExercise(planned, doneId, profile) : planned;
    const prev = await lastSessionSets(pe.exerciseId, id);
    let sets = pe.sets;
    let targetWeight = pe.target?.weight ?? 0;
    let repTargets = pe.target?.repTargets ?? Array.from({ length: pe.sets }, () => pe.repMin);
    let decision: Decision = pe.target?.decision ?? 'start';
    let reason = pe.target?.reason ?? '';

    const outcome = outcomes.get(pe.id);
    if (w.status === 'completed' && !outcome) targetWeight = (await prescribedThen(w.program_id, id, pe)) ?? targetWeight;
    if (w.status === 'completed' && outcome) {
      targetWeight = outcome.from_weight;
      if (isDeload) sets = deloadPrescription(pe.sets, 0, pe.increment).sets;
    } else if (isDeload) {
      const d = deloadPrescription(pe.sets, targetWeight, pe.increment);
      sets = d.sets;
      targetWeight = d.weight;
      decision = 'deload';
      reason = pick(DELOAD_REASON, langOf(profile));
    }
    repTargets = Array.from({ length: sets }, (_, i) => repTargets[i] ?? repTargets[repTargets.length - 1] ?? pe.repMin);

    exercises.push({
      programExerciseId: pe.id,
      exerciseId: pe.exerciseId,
      name: pe.name,
      primary: pe.primary,
      loadType: pe.loadType,
      weightNote: pe.weightNote,
      increment: pe.increment,
      sets,
      repMin: pe.repMin,
      repMax: pe.repMax,
      restSeconds: pe.restSeconds,
      notes: pe.notes,
      superset: pe.superset,
      targetWeight,
      repTargets,
      decision,
      reason,
      previous: prev ? { date: prev.date, sets: prev.sets } : null,
      logged: logged
        .filter((s) => s.program_exercise_id === pe.id)
        .map((s) => ({ setIndex: s.set_index, weight: s.weight, reps: s.reps, rir: s.rir, completed: s.completed })),
    });
  }

  return {
    id: w.id,
    programId: w.program_id,
    programDayId: w.program_day_id,
    dayName: pick(w.day_name, langOf(profile)),
    status: w.status,
    startedAt: w.started_at,
    finishedAt: w.finished_at,
    round: w.round,
    isDeload,
    exercises,
  };
}

export const setFields = {
  weight: z.number().min(0).max(1000),
  reps: z.number().int().min(0).max(100),
  rir: z.number().int().min(0).max(10).nullable().default(null),
  completed: z.boolean().default(true),
};

export const setSchema = z.object({
  programExerciseId: z.number().int(),
  setIndex: z.number().int().min(0).max(20),
  ...setFields,
});

async function workoutStatus(workoutId: number): Promise<string> {
  const w = await one<{ status: string }>('SELECT status FROM workouts WHERE id = $1', [workoutId]);
  if (!w) throw workoutNotFound();
  return w.status;
}

/** Sets of a finished workout only change through editWorkout, which also recalculates the advice based on them. */
async function mustBeRunning(workoutId: number): Promise<void> {
  if ((await workoutStatus(workoutId)) === 'completed') throw new UserError(409, 'This workout is already finished', 'Deze training is al afgerond');
}

/** Idempotent per (workout, exercise, set index) so the client can safely retry. */
export async function upsertSet(workoutId: number, input: unknown) {
  const s = setSchema.parse(input);
  await mustBeRunning(workoutId);
  const pe = await one<{ exercise_id: string }>(
    'SELECT pe.exercise_id FROM program_exercises pe JOIN workouts w ON w.program_day_id = pe.program_day_id WHERE pe.id = $1 AND w.id = $2',
    [s.programExerciseId, workoutId],
  );
  if (!pe) throw new UserError(404, 'Exercise not found', 'Oefening niet gevonden');
  await run(
    `INSERT INTO workout_sets (workout_id, program_exercise_id, exercise_id, set_index, weight, reps, rir, completed, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
     ON CONFLICT (workout_id, program_exercise_id, set_index) DO UPDATE SET
       exercise_id = excluded.exercise_id, weight = excluded.weight, reps = excluded.reps, rir = excluded.rir,
       completed = excluded.completed, updated_at = excluded.updated_at`,
    [workoutId, s.programExerciseId, pe.exercise_id, s.setIndex, s.weight, s.reps, s.rir, s.completed, nowIso()],
  );
}

export async function deleteSet(workoutId: number, programExerciseId: number, setIndex: number) {
  await mustBeRunning(workoutId);
  await tx(async (c) => {
    await run('DELETE FROM workout_sets WHERE workout_id = $1 AND program_exercise_id = $2 AND set_index = $3', [workoutId, programExerciseId, setIndex], c);
    // Keep set indices contiguous (ascending order avoids unique-key clashes).
    const later = await all<{ id: number; set_index: number }>(
      'SELECT id, set_index FROM workout_sets WHERE workout_id = $1 AND program_exercise_id = $2 AND set_index > $3 ORDER BY set_index',
      [workoutId, programExerciseId, setIndex],
      c,
    );
    for (const s of later) await run('UPDATE workout_sets SET set_index = $1 WHERE id = $2', [s.set_index - 1, s.id], c);
  });
}

export async function discardWorkout(id: number) {
  await tx(async (c) => {
    await run('DELETE FROM workout_sets WHERE workout_id = $1', [id], c);
    await run('DELETE FROM workout_outcomes WHERE workout_id = $1', [id], c);
    await run('DELETE FROM workouts WHERE id = $1', [id], c);
  });
}

async function recordsBefore(exerciseId: string, workoutId: number) {
  return (await one<{ max_weight: number | null; max_e1rm: number | null }>(
    `SELECT max(s.weight) AS max_weight, max(s.weight * (1 + least(s.reps, 15) / 30.0)) AS max_e1rm
     FROM workout_sets s JOIN workouts w ON w.id = s.workout_id
     WHERE w.status = 'completed' AND s.completed AND s.exercise_id = $1 AND w.id < $2`,
    [exerciseId, workoutId],
  ))!;
}

type EvaluatedExercise = Pick<WorkoutExercise, 'programExerciseId' | 'exerciseId' | 'targetWeight' | 'sets' | 'repMin' | 'repMax' | 'increment'>;
interface SessionResult {
  decision: Decision;
  nextWeight: number;
  repTargets: number[];
  reason: Localized;
}

/** The advice after one exercise's completed sets in a workout. A deload keeps the current target. */
export async function evaluateSession(workout: { id: number; isDeload: boolean }, ex: EvaluatedExercise, session: SetResult[], c: Queryable): Promise<SessionResult> {
  if (workout.isDeload) {
    const t = await one('SELECT weight, rep_targets FROM exercise_targets WHERE program_exercise_id = $1', [ex.programExerciseId], c);
    return {
      decision: 'deload',
      nextWeight: t?.weight ?? ex.targetWeight,
      repTargets: t?.rep_targets ?? [],
      reason: loc('Deload workout logged. After the deload you go back to your normal working weight.', 'Deloadtraining gelogd. Na de deload ga je terug naar je normale werkgewicht.'),
    };
  }
  const prev = await lastSessionSets(ex.exerciseId, workout.id, c);
  return evaluateProgression({
    repMin: ex.repMin,
    repMax: ex.repMax,
    sets: ex.sets,
    increment: ex.increment,
    prescribedWeight: ex.targetWeight,
    session,
    previous: prev?.sets ?? null,
  });
}

export async function saveOutcome(workoutId: number, ex: EvaluatedExercise, result: SessionResult, c: Queryable): Promise<void> {
  await run(
    `INSERT INTO workout_outcomes (workout_id, program_exercise_id, exercise_id, decision, from_weight, next_weight, rep_targets, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (workout_id, program_exercise_id) DO UPDATE SET decision = excluded.decision, from_weight = excluded.from_weight,
       next_weight = excluded.next_weight, rep_targets = excluded.rep_targets, reason = excluded.reason`,
    [workoutId, ex.programExerciseId, ex.exerciseId, result.decision, ex.targetWeight, result.nextWeight, JSON.stringify(result.repTargets), encode(result.reason)],
    c,
  );
}

export async function finishWorkout(id: number, profile: Profile | null): Promise<WorkoutSummary> {
  if ((await workoutStatus(id)) === 'completed') return getSummary(id, profile);
  const workout = await getWorkout(id, profile);
  const ts = nowIso();

  await tx(async (c) => {
    // Lock the row so a double tap on "Finish" cannot process the workout twice.
    const locked = await one<{ status: string }>('SELECT status FROM workouts WHERE id = $1 FOR UPDATE', [id], c);
    if (locked?.status !== 'in_progress') return;

    for (const ex of workout.exercises) {
      const done = ex.logged.filter((s) => s.completed).map((s) => ({ weight: s.weight, reps: s.reps, rir: s.rir, index: s.setIndex }));
      if (done.length === 0) continue;
      const result = await evaluateSession(workout, ex, done, c);
      await saveOutcome(id, ex, result, c);
      if (workout.isDeload) continue;

      // The same exercise with the same rep range on another program day shares one progression,
      // so "last time" and the target never disagree.
      await run(
        `UPDATE exercise_targets t SET weight = $1, rep_targets = $2, decision = $3, reason = $4, source_workout_id = $5, updated_at = $6
         FROM program_exercises pe JOIN program_days pd ON pd.id = pe.program_day_id
         WHERE t.program_exercise_id = pe.id AND pd.program_id = $7 AND pe.exercise_id = $8 AND pe.rep_min = $9 AND pe.rep_max = $10`,
        [result.nextWeight, JSON.stringify(result.repTargets), result.decision, encode(result.reason), id, ts, workout.programId, ex.exerciseId, ex.repMin, ex.repMax],
        c,
      );
    }
    await run("UPDATE workouts SET status = 'completed', finished_at = $1 WHERE id = $2", [ts, id], c);
    // The workout also counts as activity points: one entry, linked to this workout.
    await syncWorkoutActivity(id, c);
  });

  return getSummary(id, profile);
}

export async function getSummary(id: number, profile: Profile | null): Promise<WorkoutSummary> {
  const w = await one('SELECT * FROM workouts WHERE id = $1', [id]);
  if (!w) throw workoutNotFound();
  const lang = langOf(profile);
  const logged = await all('SELECT * FROM workout_sets WHERE workout_id = $1 ORDER BY program_exercise_id, set_index', [id]);
  const sets = logged.filter((s) => s.completed);
  const outcomes = await all('SELECT * FROM workout_outcomes WHERE workout_id = $1', [id]);
  const order = (await getWorkout(id, profile)).exercises.map((e) => e.programExerciseId);
  outcomes.sort((a, b) => order.indexOf(a.program_exercise_id) - order.indexOf(b.program_exercise_id));

  const result: ExerciseOutcome[] = [];
  for (const o of outcomes) {
    const exSets = sets.filter((s) => s.program_exercise_id === o.program_exercise_id).map((s) => ({ weight: s.weight, reps: s.reps, rir: s.rir }));
    const before = await recordsBefore(o.exercise_id, id);
    const newRecords: string[] = [];
    if (before.max_weight !== null && exSets.length) {
      const top = Math.max(...exSets.map((s) => s.weight));
      const bestE = Math.max(...exSets.map((s) => e1rm(s.weight, s.reps)));
      if (top > 0 && top > before.max_weight) newRecords.push(`${lang === 'nl' ? 'Zwaarste gewicht' : 'Heaviest weight'}: ${formatKg(top, lang)}`);
      else if (bestE > 0 && before.max_e1rm !== null && bestE > before.max_e1rm + 0.01)
        newRecords.push(`${lang === 'nl' ? 'Beste geschatte 1RM' : 'Best estimated 1RM'}: ${formatKg(Math.round(bestE * 10) / 10, lang)}`);
    }
    result.push({
      programExerciseId: o.program_exercise_id,
      exerciseId: o.exercise_id,
      name: exerciseName(o.exercise_id),
      decision: o.decision,
      fromWeight: o.from_weight,
      nextWeight: o.next_weight,
      repTargets: o.rep_targets,
      reason: pick(o.reason, lang),
      weightNote: ((ex) => ex && localizeExercise(ex, lang).weightNote)(getExercise(o.exercise_id)),
      sets: exSets,
      skippedSets: logged.filter((s) => s.program_exercise_id === o.program_exercise_id && !s.completed).length,
      newRecords,
    });
  }

  const start = new Date(w.started_at).getTime();
  const end = w.finished_at ? new Date(w.finished_at).getTime() : Date.now();
  return {
    workoutId: id,
    dayName: pick(w.day_name, langOf(profile)),
    durationMinutes: Math.max(1, Math.round((end - start) / 60000)),
    totalSets: sets.length,
    totalVolume: Math.round(sets.reduce((a, s) => a + s.weight * s.reps, 0)),
    outcomes: result,
  };
}

export async function listWorkouts(profile: Profile | null, limit = 50) {
  const rows = await all(
    `SELECT w.id, w.day_name AS "dayName", w.started_at AS "startedAt", w.finished_at AS "finishedAt", w.is_deload AS "isDeload",
            count(s.id)::int AS sets, coalesce(sum(s.weight * s.reps), 0) AS volume
     FROM workouts w LEFT JOIN workout_sets s ON s.workout_id = w.id AND s.completed
     WHERE w.status = 'completed'
     GROUP BY w.id ORDER BY w.finished_at DESC LIMIT $1`,
    [limit],
  );
  return rows.map((r) => ({ ...r, dayName: pick(r.dayName, langOf(profile)), volume: Math.round(r.volume) }));
}
