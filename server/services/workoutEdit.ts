// Changing a workout after it was finished: its sets and its start and end time. Everything calculated from it follows:
// the advice of this workout and of the next session with the same exercise (which looks back one session), the
// current targets that came from them, and the linked activity entry. Records and statistics are read from the sets.
import { z } from 'zod';
import type { Profile } from '../../shared/types.ts';
import { all, one, run, nowIso, tx, type Queryable } from '../db.ts';
import { encode, formatKg, loc, UserError } from '../i18n.ts';
import { syncWorkoutActivity } from './activity.ts';
import { getExercise } from './exercises.ts';
import { initialTarget, lastSessionSets } from './programs.ts';
import { evaluateSession, getWorkout, saveOutcome, setFields, workoutNotFound } from './workouts.ts';

const editSchema = z.object({
  startedAt: z.iso.datetime({ offset: true }).optional(),
  finishedAt: z.iso.datetime({ offset: true }).optional(),
  /** Every listed exercise gets exactly these sets; exercises left out stay as they are. */
  exercises: z.array(z.object({ programExerciseId: z.number().int(), sets: z.array(z.object(setFields)).max(21) })).max(50).default([]),
});

interface Outcome {
  workout_id: number;
  next_weight: number;
  rep_targets: number[];
  decision: string;
  reason: string;
}

interface TargetRow {
  id: number;
  sets: number;
  rep_min: number;
  rep_max: number;
  rest_seconds: number;
  weight: number;
  decision: string;
  reason: string;
  source_workout_id: number | null;
  updated_at: string;
}

const MAX_HOURS = 24;

export async function editWorkout(id: number, input: unknown, profile: Profile | null): Promise<void> {
  const edit = editSchema.parse(input);
  const workout = await getWorkout(id, profile);
  if (workout.status !== 'completed') throw new UserError(409, 'Finish this workout first', 'Rond deze training eerst af');

  const changed = edit.exercises.flatMap((e) => {
    const ex = workout.exercises.find((x) => x.programExerciseId === e.programExerciseId);
    if (!ex) throw new UserError(400, 'This exercise is not part of the workout', 'Deze oefening hoort niet bij de training');
    const plain = (sets: z.infer<typeof editSchema>['exercises'][number]['sets']) => JSON.stringify(sets.map((s) => [s.weight, s.reps, s.rir, s.completed]));
    return plain(e.sets) === plain(ex.logged) ? [] : [{ ex, sets: e.sets }];
  });

  await tx(async (c) => {
    const w = await one<{ started_at: string; finished_at: string; program_id: number }>('SELECT started_at, finished_at, program_id FROM workouts WHERE id = $1 FOR UPDATE', [id], c);
    if (!w) throw workoutNotFound();
    const startedAt = new Date(edit.startedAt ?? w.started_at).toISOString();
    const finishedAt = new Date(edit.finishedAt ?? w.finished_at).toISOString();
    const timesChanged = startedAt !== w.started_at || finishedAt !== w.finished_at;
    if (timesChanged) await checkTimes(id, w.finished_at, startedAt, finishedAt, c);

    // What each exercise's targets were based on, before anything changes.
    const exerciseIds = [...new Set(changed.map(({ ex }) => ex.exerciseId))];
    const before = new Map<string, Outcome | undefined>();
    const wasLast = new Map<string, boolean>();
    const programs = await all<{ id: number }>("SELECT id FROM programs WHERE id = $1 OR status = 'active' ORDER BY id", [w.program_id], c);
    const targets = async (programId: number, exerciseId: string) =>
      all<TargetRow>(
        `SELECT pe.id, pe.sets, pe.rep_min, pe.rep_max, pe.rest_seconds, t.weight, t.decision, t.reason, t.source_workout_id, t.updated_at
         FROM exercise_targets t JOIN program_exercises pe ON pe.id = t.program_exercise_id JOIN program_days d ON d.id = pe.program_day_id
         WHERE d.program_id = $1 AND pe.exercise_id = $2 ORDER BY pe.id`,
        [programId, exerciseId],
        c,
      );
    const key = (programId: number, exerciseId: string, t: TargetRow) => `${programId}:${exerciseId}:${t.rep_min}:${t.rep_max}`;
    for (const exerciseId of exerciseIds) {
      wasLast.set(exerciseId, (await lastSessionSets(exerciseId, undefined, c))?.workoutId === id);
      for (const p of programs) for (const t of await targets(p.id, exerciseId)) before.set(key(p.id, exerciseId, t), await latestOutcome(p.id, exerciseId, t, c));
    }

    if (timesChanged) await run('UPDATE workouts SET started_at = $1, finished_at = $2 WHERE id = $3', [startedAt, finishedAt, id], c);

    for (const { ex, sets } of changed) {
      await run('DELETE FROM workout_sets WHERE workout_id = $1 AND program_exercise_id = $2', [id, ex.programExerciseId], c);
      for (const [index, s] of sets.entries()) {
        await run(
          `INSERT INTO workout_sets (workout_id, program_exercise_id, exercise_id, set_index, weight, reps, rir, completed, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [id, ex.programExerciseId, ex.exerciseId, index, s.weight, s.reps, s.rir, s.completed, nowIso()],
          c,
        );
      }
      const done = sets.flatMap((s, index) => (s.completed ? [{ weight: s.weight, reps: s.reps, rir: s.rir, index }] : []));
      if (done.length === 0) await run('DELETE FROM workout_outcomes WHERE workout_id = $1 AND program_exercise_id = $2', [id, ex.programExerciseId], c);
      // The advice after a deload is the target of that moment, whatever was lifted: keep it.
      else if (!workout.isDeload || !(await one('SELECT 1 FROM workout_outcomes WHERE workout_id = $1 AND program_exercise_id = $2', [id, ex.programExerciseId], c)))
        await saveOutcome(id, ex, await evaluateSession(workout, ex, done, c), c);
    }

    if (!workout.isDeload) {
      for (const { ex } of changed) await recalculateNext(id, ex.exerciseId, ex.increment, c);
      for (const exerciseId of exerciseIds) {
        for (const p of programs) {
          for (const t of await targets(p.id, exerciseId)) {
            const old = before.get(key(p.id, exerciseId, t));
            const latest = await latestOutcome(p.id, exerciseId, t, c);
            const fresh = t.source_workout_id === null && t.decision === 'start';
            // A weight set by hand has its own reason, so it never matches and is kept.
            const fromEngine = old ? t.source_workout_id === old.workout_id && t.weight === old.next_weight && t.reason === old.reason : fresh;
            if (fromEngine && latest) await saveTarget(t.id, { ...latest, repTargets: latest.rep_targets, weight: latest.next_weight, source: latest.workout_id }, c);
            else if (fromEngine && old) {
              // No session with this exercise is left in the program: back to the weight this workout started from.
              const weight = changed.find(({ ex }) => ex.exerciseId === exerciseId)!.ex.targetWeight;
              const reason = encode(loc(`Back to the weight from before the workout you changed: ${formatKg(weight, 'en')}.`, `Terug naar het gewicht van vóór de training die je hebt gewijzigd: ${formatKg(weight, 'nl')}.`));
              await saveTarget(t.id, { weight, repTargets: Array.from({ length: t.sets }, () => t.rep_min), decision: 'start', reason, source: null }, c);
            } else if (fresh && profile && t.updated_at > w.finished_at && (wasLast.get(exerciseId) || (await lastSessionSets(exerciseId, undefined, c))?.workoutId === id)) {
              // A starting weight that was derived from this workout, in a newer program or after a swap.
              const draft = { exerciseId, sets: t.sets, repMin: t.rep_min, repMax: t.rep_max, restSeconds: t.rest_seconds, startWeight: t.weight };
              const next = await initialTarget(getExercise(exerciseId)!, draft, profile, c);
              await saveTarget(t.id, { ...next, reason: encode(next.reason), source: null }, c);
            }
          }
        }
      }
    }

    // Follows the new times; an entry you deleted stays deleted.
    if (timesChanged) await syncWorkoutActivity(id, c, { create: false });
  });
}

/** Workouts keep their order: the rotation and "last time" depend on it. */
async function checkTimes(id: number, oldFinish: string, startedAt: string, finishedAt: string, c: Queryable): Promise<void> {
  if (finishedAt <= startedAt) throw new UserError(400, 'The end must be after the start', 'Het einde moet na het begin liggen');
  if (Date.parse(finishedAt) - Date.parse(startedAt) > MAX_HOURS * 3_600_000) throw new UserError(400, 'A workout can last 24 hours at most', 'Een training kan hoogstens 24 uur duren');
  if (Date.parse(finishedAt) > Date.now()) throw new UserError(400, 'The end cannot be in the future', 'Het einde kan niet in de toekomst liggen');
  const passed = await one(
    `SELECT 1 FROM workouts WHERE status = 'completed' AND id <> $1
       AND ((finished_at < $2 AND finished_at >= $3) OR (finished_at > $2 AND finished_at <= $3)) LIMIT 1`,
    [id, oldFinish, finishedAt],
    c,
  );
  if (passed) throw new UserError(400, 'This would move the workout past another one', 'Zo komt de training voor of na een andere training te liggen');
}

/** The most recent advice in a program for an exercise with this rep range; deloads don't change targets. */
async function latestOutcome(programId: number, exerciseId: string, range: { rep_min: number; rep_max: number }, c: Queryable) {
  return one<Outcome>(
    `SELECT o.workout_id, o.next_weight, o.rep_targets, o.decision, o.reason
     FROM workout_outcomes o JOIN workouts w ON w.id = o.workout_id JOIN program_exercises pe ON pe.id = o.program_exercise_id
     WHERE w.program_id = $1 AND w.status = 'completed' AND NOT w.is_deload AND o.exercise_id = $2 AND pe.rep_min = $3 AND pe.rep_max = $4
     ORDER BY w.finished_at DESC, w.id DESC LIMIT 1`,
    [programId, exerciseId, range.rep_min, range.rep_max],
    c,
  );
}

/** The next session with this exercise was judged against the edited one ("second time in a row"); judge it again. */
async function recalculateNext(id: number, exerciseId: string, increment: number, c: Queryable): Promise<void> {
  const next = await one<{ workout_id: number; program_exercise_id: number; from_weight: number; sets: number; rep_min: number; rep_max: number }>(
    `SELECT o.workout_id, o.program_exercise_id, o.from_weight, pe.sets, pe.rep_min, pe.rep_max
     FROM workout_outcomes o JOIN workouts w ON w.id = o.workout_id JOIN program_exercises pe ON pe.id = o.program_exercise_id
     WHERE w.status = 'completed' AND NOT w.is_deload AND o.exercise_id = $1 AND w.id > $2 ORDER BY w.finished_at, w.id LIMIT 1`,
    [exerciseId, id],
    c,
  );
  if (!next) return;
  const session = await all<{ weight: number; reps: number; rir: number | null; index: number }>(
    'SELECT weight, reps, rir, set_index AS index FROM workout_sets WHERE workout_id = $1 AND program_exercise_id = $2 AND completed ORDER BY set_index',
    [next.workout_id, next.program_exercise_id],
    c,
  );
  if (session.length === 0) return;
  const ex = {
    programExerciseId: next.program_exercise_id,
    exerciseId,
    targetWeight: next.from_weight,
    sets: next.sets,
    repMin: next.rep_min,
    repMax: next.rep_max,
    increment,
  };
  await saveOutcome(next.workout_id, ex, await evaluateSession({ id: next.workout_id, isDeload: false }, ex, session, c), c);
}

/** `updated_at` stays: a correction must not make an old program's target look newer than the current one. */
async function saveTarget(peId: number, t: { weight: number; repTargets: number[]; decision: string; reason: string; source: number | null }, c: Queryable): Promise<void> {
  await run(
    'UPDATE exercise_targets SET weight = $1, rep_targets = $2, decision = $3, reason = $4, source_workout_id = $5 WHERE program_exercise_id = $6',
    [t.weight, JSON.stringify(t.repTargets), t.decision, t.reason, t.source, peId],
    c,
  );
}
