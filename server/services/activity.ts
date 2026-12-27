// Activity points: logged activities, daily steps, the week summary and the link with gym workouts.
// Every number of points comes from shared/activityPoints.ts; this file only stores and adds them up.
import {
  addDays,
  calculateActivityPoints,
  calculateStepPoints,
  dayGoals,
  daysOf,
  DEFAULT_DAILY_POINTS_GOAL,
  DEFAULT_WORKOUT_COMPENDIUM_CODE,
  STRAIGHT_SETS_COMPENDIUM_CODE,
  estimateKcal,
  getWeekRange,
  isoWeekOf,
  lastWeeks,
  localDate,
  summarizeWeek,
  weekGoals,
  workoutDurationMinutes,
  type ActivityCategory,
  type DayGoal,
  type PointsGroup,
  type WeekRange,
} from '../../shared/activityPoints.ts';
import type { ActivityHistoryWeek, ActivityLog, ActivitySettings, ActivityShortcut, ActivityType, ActivityWeekSummary, DailySteps } from '../../shared/types.ts';
import { all, getPool, getSetting, nowIso, one, run, type Queryable } from '../db.ts';
import { UserError } from '../i18n.ts';
import { getProfile } from './profile.ts';

// --- Settings ---

const SETTINGS_KEY = 'activity';
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const DEFAULT_REMINDER_TIME = '20:00';

async function defaultWorkoutTypeId(db: Queryable): Promise<number> {
  const row = await one<{ id: number }>('SELECT id FROM activity_types WHERE compendium_code = $1', [DEFAULT_WORKOUT_COMPENDIUM_CODE], db);
  if (!row) throw new Error('Activity types are not seeded');
  return row.id;
}

/** The daily goal from a date on. A change starts on the day it is made, so the days before keep their goal. */
interface GoalFrom {
  from: string;
  points: number;
}

type StoredSettings = Partial<Omit<ActivitySettings, 'dailyPointsGoal'>> & { dailyGoals?: GoalFrom[] };

async function readStored(): Promise<StoredSettings> {
  try {
    return JSON.parse((await getSetting(SETTINGS_KEY)) ?? '{}') ?? {};
  } catch {
    return {}; // unreadable: use the defaults
  }
}

/** The daily goals, oldest first; never empty. The first one is set by migration 12. */
const goalsOf = (stored: StoredSettings, today: string): GoalFrom[] => (stored.dailyGoals?.length ? stored.dailyGoals : [{ from: today, points: DEFAULT_DAILY_POINTS_GOAL }]);

export async function getActivitySettings(db: Queryable = getPool()): Promise<ActivitySettings> {
  const stored = await readStored();
  let typeId = stored.defaultWorkoutActivityTypeId;
  // The chosen type may have been switched off since; fall back to the default then.
  const usable = typeId ? await one('SELECT 1 FROM activity_types WHERE id = $1 AND is_active', [typeId], db) : null;
  if (!usable) typeId = await defaultWorkoutTypeId(db);
  return {
    dailyPointsGoal: goalsOf(stored, localDate()).at(-1)!.points,
    defaultWorkoutActivityTypeId: typeId!,
    reminder: typeof stored.reminder === 'boolean' ? stored.reminder : true,
    reminderTime: typeof stored.reminderTime === 'string' && TIME_RE.test(stored.reminderTime) ? stored.reminderTime : DEFAULT_REMINDER_TIME,
    goalPush: typeof stored.goalPush === 'boolean' ? stored.goalPush : true,
  };
}

export async function saveActivitySettings(update: Partial<ActivitySettings>): Promise<ActivitySettings> {
  if (update.defaultWorkoutActivityTypeId !== undefined) await activeType(update.defaultWorkoutActivityTypeId);
  const { dailyPointsGoal, ...rest } = { ...(await getActivitySettings()), ...update };
  const today = localDate();
  const goals = goalsOf(await readStored(), today);
  const dailyGoals = dailyPointsGoal === goals.at(-1)!.points ? goals : [...goals.filter((g) => g.from < today), { from: today, points: dailyPointsGoal }];
  const next: StoredSettings = { ...rest, dailyGoals };
  await run('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [SETTINGS_KEY, JSON.stringify(next)]);
  return getActivitySettings();
}

/**
 * The superset setting changed: a gym workout then counts as the matching Compendium activity (circuit with supersets,
 * or straight sets). Another activity picked by hand is kept.
 */
export async function matchWorkoutTypeToSupersets(supersets: boolean): Promise<void> {
  const [from, to] = supersets ? [STRAIGHT_SETS_COMPENDIUM_CODE, DEFAULT_WORKOUT_COMPENDIUM_CODE] : [DEFAULT_WORKOUT_COMPENDIUM_CODE, STRAIGHT_SETS_COMPENDIUM_CODE];
  const current = await getType((await getActivitySettings()).defaultWorkoutActivityTypeId);
  if (current?.compendiumCode !== from) return;
  const next = await one<{ id: number }>('SELECT id FROM activity_types WHERE compendium_code = $1 AND is_active', [to]);
  if (next) await saveActivitySettings({ defaultWorkoutActivityTypeId: next.id });
}

// --- Activity types ---

const TYPE_COLUMNS = `t.id, t.compendium_code AS "compendiumCode", t.name, t.category, t.met, t.source, t.is_active AS "isActive",
  t.sort_order AS "sortOrder"`;

export async function listActivityTypes(includeInactive = false): Promise<ActivityType[]> {
  return all<ActivityType>(
    `SELECT ${TYPE_COLUMNS}, u.last AS "lastUsedOn"
     FROM activity_types t
     LEFT JOIN (SELECT activity_type_id, max(performed_on) AS last FROM activity_logs WHERE source = 'manual' GROUP BY activity_type_id) u
       ON u.activity_type_id = t.id
     WHERE $1 OR t.is_active
     ORDER BY t.source, t.sort_order, t.name`,
    [includeInactive],
  );
}

async function getType(id: number, db: Queryable = getPool()): Promise<ActivityType | undefined> {
  return one<ActivityType>(`SELECT ${TYPE_COLUMNS}, NULL AS "lastUsedOn" FROM activity_types t WHERE t.id = $1`, [id], db);
}

async function activeType(id: number, db: Queryable = getPool()): Promise<ActivityType> {
  const type = await getType(id, db);
  if (!type || !type.isActive) throw new UserError(400, 'Unknown activity', 'Onbekende activiteit');
  return type;
}

export interface CustomTypeInput {
  name: string;
  category: ActivityCategory;
  met: number;
}

export async function createCustomType(input: CustomTypeInput): Promise<ActivityType> {
  const sortOrder = (await one<{ n: number }>("SELECT coalesce(max(sort_order), 0) + 1 AS n FROM activity_types WHERE source = 'custom'"))!.n;
  const row = await one<{ id: number }>(
    "INSERT INTO activity_types (name, category, met, source, sort_order) VALUES ($1, $2, $3, 'custom', $4) RETURNING id",
    [input.name, input.category, input.met, sortOrder],
  );
  return (await getType(row!.id))!;
}

export async function updateCustomType(id: number, patch: Partial<CustomTypeInput> & { isActive?: boolean }): Promise<ActivityType> {
  const type = await getType(id);
  if (!type) throw new UserError(404, 'Activity not found', 'Activiteit niet gevonden');
  // The Compendium asks that its values are not changed.
  if (type.source !== 'custom') throw new UserError(403, 'Compendium activities cannot be changed', 'Activiteiten uit het Compendium kun je niet wijzigen');
  await run(
    `UPDATE activity_types SET name = coalesce($2, name), category = coalesce($3, category), met = coalesce($4, met), is_active = coalesce($5, is_active)
     WHERE id = $1`,
    [id, patch.name ?? null, patch.category ?? null, patch.met ?? null, patch.isActive ?? null],
  );
  return (await getType(id))!;
}

// --- Logged activities ---

const LOG_SELECT = `SELECT l.id, l.activity_type_id AS "activityTypeId", t.name, t.category, l.performed_on AS "performedOn",
  l.duration_min AS "durationMin", l.met_snapshot AS "metSnapshot", l.points, l.source, l.workout_session_id AS "workoutSessionId",
  l.duration_overridden AS "durationOverridden", l.client_id AS "clientId", l.note
  FROM activity_logs l JOIN activity_types t ON t.id = l.activity_type_id`;

type LogRow = Omit<ActivityLog, 'kcal'>;

const withKcal = (row: LogRow, weightKg: number | null): ActivityLog => ({ ...row, kcal: estimateKcal(row.metSnapshot, row.durationMin, weightKg) });

async function bodyWeightKg(): Promise<number | null> {
  return (await getProfile())?.weightKg ?? null;
}

export async function listLogs(range: WeekRange): Promise<ActivityLog[]> {
  const weight = await bodyWeightKg();
  const rows = await all<LogRow>(`${LOG_SELECT} WHERE l.performed_on BETWEEN $1 AND $2 ORDER BY l.performed_on DESC, l.id DESC`, [range.start, range.end]);
  return rows.map((r) => withKcal(r, weight));
}

/** An activity logged by hand, as Open Nutrilog reads it. Gym workouts have their own list; steps aren't in either. */
export interface LoggedActivity {
  id: number;
  date: string;
  name: string;
  category: ActivityCategory;
  minutes: number;
  met: number;
}

export async function loggedActivities(from: string, to: string): Promise<LoggedActivity[]> {
  return all<LoggedActivity>(
    `SELECT l.id, l.performed_on AS date, t.name, t.category, l.duration_min AS minutes, l.met_snapshot AS met
     FROM activity_logs l JOIN activity_types t ON t.id = l.activity_type_id
     WHERE l.source = 'manual' AND l.performed_on BETWEEN $1 AND $2 ORDER BY l.performed_on, l.id`,
    [from, to],
  );
}

export async function getLog(id: number): Promise<ActivityLog> {
  const row = await one<LogRow>(`${LOG_SELECT} WHERE l.id = $1`, [id]);
  if (!row) throw new UserError(404, 'Activity not found', 'Activiteit niet gevonden');
  return withKcal(row, await bodyWeightKg());
}

export interface LogInput {
  activityTypeId: number;
  performedOn: string;
  durationMin: number;
  note?: string;
  clientId?: string;
}

export async function createLog(input: LogInput): Promise<ActivityLog> {
  // Sent again from the offline queue: the first copy stands.
  if (input.clientId) {
    const existing = await one<{ id: number }>('SELECT id FROM activity_logs WHERE client_id = $1', [input.clientId]);
    if (existing) return getLog(existing.id);
  }
  const type = await activeType(input.activityTypeId);
  const ts = nowIso();
  const row = await one<{ id: number }>(
    `INSERT INTO activity_logs (activity_type_id, performed_on, duration_min, met_snapshot, points, source, client_id, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'manual', $6, $7, $8, $8)
     ON CONFLICT (client_id) DO UPDATE SET client_id = excluded.client_id
     RETURNING id`,
    [type.id, input.performedOn, input.durationMin, type.met, calculateActivityPoints(type.met, input.durationMin), input.clientId ?? null, input.note ?? '', ts],
  );
  return getLog(row!.id);
}

export async function updateLog(id: number, patch: Partial<Omit<LogInput, 'clientId'>>): Promise<ActivityLog> {
  const current = await one<LogRow>(`${LOG_SELECT} WHERE l.id = $1`, [id]);
  if (!current) throw new UserError(404, 'Activity not found', 'Activiteit niet gevonden');
  // A new type takes its current MET; otherwise the snapshot stays, so history doesn't shift.
  const met = patch.activityTypeId !== undefined && patch.activityTypeId !== current.activityTypeId ? (await activeType(patch.activityTypeId)).met : current.metSnapshot;
  const duration = patch.durationMin ?? current.durationMin;
  const overridden = current.durationOverridden || (current.source === 'workout' && patch.durationMin !== undefined);
  await run(
    `UPDATE activity_logs SET activity_type_id = $2, performed_on = $3, duration_min = $4, met_snapshot = $5, points = $6, note = $7,
       duration_overridden = $8, updated_at = $9
     WHERE id = $1`,
    [id, patch.activityTypeId ?? current.activityTypeId, patch.performedOn ?? current.performedOn, duration, met, calculateActivityPoints(met, duration), patch.note ?? current.note, overridden, nowIso()],
  );
  return getLog(id);
}

export async function deleteLog(id: number): Promise<void> {
  if (!(await run('DELETE FROM activity_logs WHERE id = $1', [id]))) throw new UserError(404, 'Activity not found', 'Activiteit niet gevonden');
}

// --- Steps ---

/**
 * The activity + duration pairs logged by hand most recently, newest first: what you are likely to log again.
 * Hidden types and gym workouts (they log themselves) are left out.
 */
export async function recentShortcuts(limit = 3): Promise<ActivityShortcut[]> {
  return all<ActivityShortcut>(
    `SELECT l.activity_type_id AS "activityTypeId", l.duration_min AS "durationMin"
     FROM activity_logs l JOIN activity_types t ON t.id = l.activity_type_id
     WHERE l.source = 'manual' AND t.is_active
     GROUP BY l.activity_type_id, l.duration_min
     ORDER BY max(l.created_at) DESC, max(l.id) DESC
     LIMIT $1`,
    [limit],
  );
}

export async function putSteps(date: string, steps: number): Promise<DailySteps> {
  const points = calculateStepPoints(steps);
  // One total per day: a new value replaces the old one; zero clears the day (Home Assistant may fill it again).
  if (steps === 0) await run('DELETE FROM daily_steps WHERE day = $1', [date]);
  else
    await run(
      `INSERT INTO daily_steps (day, steps, points, updated_at, source) VALUES ($1, $2, $3, $4, 'manual')
       ON CONFLICT (day) DO UPDATE SET steps = excluded.steps, points = excluded.points, updated_at = excluded.updated_at, source = 'manual'`,
      [date, steps, points, nowIso()],
    );
  return { date, steps, points, source: 'manual' };
}

/**
 * A day's total read from Home Assistant. It fills empty days and updates its own, never a total typed in.
 * Returns whether anything changed.
 */
export async function putImportedSteps(date: string, steps: number): Promise<boolean> {
  const changed = await run(
    `INSERT INTO daily_steps (day, steps, points, updated_at, source) VALUES ($1, $2, $3, $4, 'home_assistant')
     ON CONFLICT (day) DO UPDATE SET steps = excluded.steps, points = excluded.points, updated_at = excluded.updated_at
     WHERE daily_steps.source = 'home_assistant' AND daily_steps.steps <> excluded.steps`,
    [date, steps, calculateStepPoints(steps), nowIso()],
  );
  return changed > 0;
}

async function listSteps(start: string, end: string): Promise<DailySteps[]> {
  return all<DailySteps>('SELECT day AS date, steps, points, source FROM daily_steps WHERE day BETWEEN $1 AND $2 ORDER BY day', [start, end]);
}

// --- Week summary and history ---

/** Points per day that has any, oldest first. */
async function pointsPerDay(start: string, end: string): Promise<{ day: string; points: number }[]> {
  return all<{ day: string; points: number }>(
    `SELECT day, sum(points)::int AS points FROM (
       SELECT performed_on AS day, points FROM activity_logs WHERE performed_on BETWEEN $1 AND $2
       UNION ALL SELECT day, points FROM daily_steps WHERE day BETWEEN $1 AND $2
     ) p GROUP BY day ORDER BY day`,
    [start, end],
  );
}

/**
 * The daily goal of a date, or null before the goal started counting: the day it was first set, or the first day
 * with points when that is later (a new user is not behind for the days before they began).
 */
async function dailyGoalOn(today: string): Promise<(date: string) => number | null> {
  const goals = goalsOf(await readStored(), today);
  const first = await one<{ day: string | null }>(
    'SELECT least((SELECT min(performed_on) FROM activity_logs), (SELECT min(day) FROM daily_steps)) AS day',
  );
  const began = first?.day && first.day < today ? first.day : today;
  const start = goals[0].from > began ? goals[0].from : began;
  return (date) => (date < start ? null : (goals.findLast((g) => g.from <= date) ?? goals[0]).points);
}

export async function weekSummary(week: string | Date = new Date(), now: Date = week instanceof Date ? week : new Date()): Promise<ActivityWeekSummary> {
  const range = getWeekRange(week);
  const today = localDate(now);
  const goalOn = await dailyGoalOn(today);
  const [entries, steps, weight, before] = await Promise.all([listLogs(range), listSteps(range.start, range.end), bodyWeightKg(), goalsBefore(range.start, goalOn, today)]);
  return {
    ...range,
    ...summarizeWeek(range, entries, steps),
    entries,
    steps,
    bodyWeightKg: weight,
    goalBases: daysOf(range).map(goalOn),
    carriedIn: before.carried,
    streakIn: before.streak,
  };
}

/** Where the days before a date ended: what they carry over, and the streak. Always added up from the stored points. */
async function goalsBefore(date: string, goalOn: (date: string) => number | null, today: string) {
  const points = new Map((await pointsPerDay('0001-01-01', addDays(date, -1))).map((r) => [r.day, r.points]));
  const days = [];
  for (let d = addDays(date, -1), base = goalOn(d); base !== null; d = addDays(d, -1), base = goalOn(d)) days.unshift({ date: d, total: points.get(d) ?? 0, base });
  return dayGoals(days, today);
}

/** Today's goal with what earlier days carry over, and the streak. */
export async function todayGoal(now: Date = new Date()): Promise<{ summary: ActivityWeekSummary; today: DayGoal; streak: number }> {
  const summary = await weekSummary(now);
  const { days, streak } = weekGoals(summary, localDate(now));
  return { summary, today: days.at(-1)!, streak };
}

/** Points per week, oldest first, ending with the current week. */
export async function weekHistory(count: number, now: string | Date = new Date()): Promise<ActivityHistoryWeek[]> {
  const weeks = lastWeeks(count, now);
  const perWeek = new Map<string, number>();
  for (const r of await pointsPerDay(weeks[0].start, weeks[weeks.length - 1].end)) perWeek.set(isoWeekOf(r.day), (perWeek.get(isoWeekOf(r.day)) ?? 0) + r.points);
  return weeks.map((w) => ({ week: w.week, start: w.start, points: perWeek.get(w.week) ?? 0 }));
}

// --- Gym workouts ---

/**
 * Creates or updates the activity entry of a finished workout: one per workout (unique workout_session_id), so
 * finishing twice changes nothing. A duration changed by hand is kept. Discarding the workout removes the entry
 * (ON DELETE CASCADE). `create: false` only updates an existing entry, for a workout that was finished before.
 */
export async function syncWorkoutActivity(workoutId: number, db: Queryable, { create = true } = {}): Promise<void> {
  const w = await one<{ started_at: string; finished_at: string | null }>("SELECT started_at, finished_at FROM workouts WHERE id = $1 AND status = 'completed'", [workoutId], db);
  if (!w?.finished_at) return;
  const performedOn = localDate(w.started_at);
  const duration = workoutDurationMinutes(w.started_at, w.finished_at);
  const existing = await one<{ id: number; duration_min: number; duration_overridden: boolean; met_snapshot: number }>(
    'SELECT id, duration_min, duration_overridden, met_snapshot FROM activity_logs WHERE workout_session_id = $1',
    [workoutId],
    db,
  );
  const ts = nowIso();
  if (existing) {
    const minutes = existing.duration_overridden ? existing.duration_min : duration;
    await run('UPDATE activity_logs SET performed_on = $2, duration_min = $3, points = $4, updated_at = $5 WHERE id = $1', [existing.id, performedOn, minutes, calculateActivityPoints(existing.met_snapshot, minutes), ts], db);
    return;
  }
  if (!create) return;
  const { defaultWorkoutActivityTypeId } = await getActivitySettings(db);
  const type = (await getType(defaultWorkoutActivityTypeId, db))!;
  await run(
    `INSERT INTO activity_logs (activity_type_id, performed_on, duration_min, met_snapshot, points, source, workout_session_id, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, 'workout', $6, $7, $7)
     ON CONFLICT (workout_session_id) DO NOTHING`,
    [type.id, performedOn, duration, type.met, calculateActivityPoints(type.met, duration), workoutId, ts],
    db,
  );
}

// --- Coach context ---

const GROUP_LABEL: Record<PointsGroup, { en: string; nl: string }> = {
  steps: { en: 'steps', nl: 'stappen' },
  cardio: { en: 'cardio', nl: 'cardio' },
  strength: { en: 'strength', nl: 'kracht' },
  other: { en: 'other', nl: 'overig' },
};

/** Activity points for the coach: computed here, the AI only talks about them. */
export async function activityFacts(lang: 'en' | 'nl', now: Date = new Date()): Promise<string | null> {
  const { summary, today, streak } = await todayGoal(now);
  const history = await weekHistory(5, now);
  const previous = history.slice(0, 4);
  if (summary.total === 0 && previous.every((w) => w.points === 0)) return null;
  const parts = (Object.keys(summary.byGroup) as PointsGroup[])
    .filter((g) => summary.byGroup[g] > 0)
    .map((g) => `${GROUP_LABEL[g][lang]} ${summary.byGroup[g]}`)
    .join(', ');
  const weeks = previous.map((w) => `${w.week} ${w.points}`).join(', ');
  const { total, goal, base, carried } = today;
  if (lang === 'nl') {
    const carry = carried > 0 ? `, plus ${carried} tekort van eerdere dagen` : carried < 0 ? `, min ${-carried} over van eerdere dagen` : '';
    return `Bewegingspunten (MET-minuten / 3,5; 100 punten ≈ 10.000 stappen): vandaag (${today.date}) ${total} van het dagdoel ${goal} (basis ${base}${carry}). Wat een dag tekortkomt, komt bij de volgende dag; wat er te veel is, gaat ervan af. Deze week (${summary.week}) ${summary.total} punten${parts ? ` (${parts})` : ''}. Vorige 4 weken, oudste eerst: ${weeks}. Dagdoel ${streak} dag(en) op rij gehaald.`;
  }
  const carry = carried > 0 ? `, plus ${carried} short from earlier days` : carried < 0 ? `, minus ${-carried} extra from earlier days` : '';
  return `Activity points (MET minutes / 3.5; 100 points ≈ 10,000 steps): today (${today.date}) ${total} of today's goal ${goal} (daily goal ${base}${carry}). What a day falls short is added to the next day; what it has extra is taken off. This week (${summary.week}) ${summary.total} points${parts ? ` (${parts})` : ''}. Previous 4 weeks, oldest first: ${weeks}. Daily goal reached ${streak} day(s) in a row.`;
}
