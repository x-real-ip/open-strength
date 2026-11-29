// Body weight over time, one entry per day. The latest entry is the profile's weight, so the
// heuristic starting weights (weights.ts) always use your current body weight.
//
// When linked with Open Nutrilog, your weight comes from there only: its weigh-ins arrive through the integration
// API (applyBodyWeight), and weigh-ins can't be logged or removed here.
import type { BodyWeightEntry, Profile } from '../../shared/types.ts';
import { all, getPool, nowIso, one, run, type Queryable } from '../db.ts';
import { UserError } from '../i18n.ts';
import { linked } from './nutrilog.ts';
import { getProfile, saveProfile } from './profile.ts';

/** Today in the Netherlands as YYYY-MM-DD; the client normally sends its own date. */
export function today(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
}

export async function listBodyWeights(db: Queryable = getPool()): Promise<BodyWeightEntry[]> {
  return all<BodyWeightEntry>('SELECT id, measured_on AS "date", weight_kg AS "weightKg" FROM body_weights ORDER BY measured_on', [], db);
}

/** Record a weight for a day (replacing that day's entry) without touching the profile. */
export async function recordBodyWeight(weightKg: number, date: string = today(), db: Queryable = getPool()): Promise<void> {
  await run(
    `INSERT INTO body_weights (measured_on, weight_kg, created_at) VALUES ($1, $2, $3)
     ON CONFLICT (measured_on) DO UPDATE SET weight_kg = excluded.weight_kg, created_at = excluded.created_at`,
    [date, weightKg, nowIso()],
    db,
  );
}

/** The profile follows the most recent entry. */
async function syncProfile(): Promise<void> {
  const latest = await one<{ weight_kg: number }>('SELECT weight_kg FROM body_weights ORDER BY measured_on DESC LIMIT 1');
  const profile = await getProfile();
  if (latest && profile && profile.weightKg !== latest.weight_kg) await saveProfile({ ...profile, weightKg: latest.weight_kg });
}

/** Linked with Open Nutrilog, weigh-ins are entered there. */
function refuseWhenLinked(): void {
  if (linked())
    throw new UserError(
      409,
      'Your weight comes from Open Nutrilog. Log or remove weigh-ins there.',
      'Je gewicht komt uit Open Nutrilog. Voeg wegingen daar toe of verwijder ze daar.',
    );
}

export async function logBodyWeight(weightKg: number, date?: string): Promise<BodyWeightEntry[]> {
  refuseWhenLinked();
  await recordBodyWeight(weightKg, date ?? today());
  await syncProfile();
  return listBodyWeights();
}

export async function deleteBodyWeight(id: number): Promise<BodyWeightEntry[]> {
  refuseWhenLinked();
  await run('DELETE FROM body_weights WHERE id = $1', [id]);
  await syncProfile();
  return listBodyWeights();
}

/**
 * Editing the weight in the profile also counts as today's weigh-in. Linked with Open Nutrilog, the profile keeps the
 * weight from there (a first profile takes the weight you enter, until Open Nutrilog sends one).
 */
export function profileWeightFor(before: Profile | null, raw: unknown): unknown {
  if (!linked() || !before || typeof raw !== 'object' || raw === null) return raw;
  return { ...raw, weightKg: before.weightKg };
}

export async function noteProfileWeight(before: Profile | null, after: Profile): Promise<void> {
  if (linked()) return;
  if (!before || before.weightKg !== after.weightKg) await recordBodyWeight(after.weightKg);
}

/** A weigh-in from Open Nutrilog (or its removal): stored here, never sent back. */
export async function applyBodyWeight(day: string, weightKg: number | null): Promise<void> {
  if (weightKg === null) await run('DELETE FROM body_weights WHERE measured_on = $1', [day]);
  else await recordBodyWeight(Math.round(weightKg * 10) / 10, day);
  await syncProfile();
}
