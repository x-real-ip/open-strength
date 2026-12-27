// Activity points: the one place where points, kcal and week boundaries are calculated. The server stores
// what these functions return; the PWA uses them only for the live preview before saving. Neither the UI nor
// the AI computes points any other way.
//
// Points are proportional to energy use (MET values from the 2024 Adult Compendium of Physical Activities):
//   points = MET × minutes / 3.5
// so 1 point = 1 minute of walking at 3.5 MET ≈ 100 steps, and 10,000 steps = 100 points.

export const TIME_ZONE = 'Europe/Amsterdam';
export const DEFAULT_DAILY_POINTS_GOAL = 100;
/** Strength circuit with supersets: the default activity for a finished gym workout. */
export const DEFAULT_WORKOUT_COMPENDIUM_CODE = '02055';
/** The same for a workout of straight sets: strength training, multiple exercises. */
export const STRAIGHT_SETS_COMPENDIUM_CODE = '02054';
export const WORKOUT_MIN_MINUTES = 5;
export const WORKOUT_MAX_MINUTES = 180;
export const CUSTOM_MET_MIN = 1.0;
export const CUSTOM_MET_MAX = 20.0;

export const ACTIVITY_CATEGORIES = ['walking', 'running', 'cycling', 'strength', 'conditioning', 'mobility', 'other'] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

/** The groups the week overview splits points into. */
export type PointsGroup = 'steps' | 'cardio' | 'strength' | 'other';
export const POINTS_GROUPS: PointsGroup[] = ['steps', 'cardio', 'strength', 'other'];

export function pointsGroupOf(category: ActivityCategory): Exclude<PointsGroup, 'steps'> {
  if (category === 'strength') return 'strength';
  if (category === 'walking' || category === 'running' || category === 'cycling' || category === 'conditioning') return 'cardio';
  return 'other';
}

/** Points for one entry, rounded to a whole point. */
export function calculateActivityPoints(met: number, minutes: number): number {
  if (!(met > 0) || !(minutes > 0)) return 0;
  return Math.round((met * minutes) / 3.5);
}

/** The whole minutes of an activity it takes to earn at least this many points. */
export function minutesForPoints(met: number, points: number): number {
  if (!(met > 0) || !(points > 0)) return 0;
  let minutes = Math.max(1, Math.floor((points * 3.5) / met));
  while (calculateActivityPoints(met, minutes) < points) minutes++;
  return minutes;
}

/** A day for the daily goal: its points, and the daily goal that applied (null: before the goal started counting). */
export interface GoalDay {
  date: string;
  total: number;
  base: number | null;
}

export interface DayGoal {
  date: string;
  total: number;
  /** The daily goal itself, before the carry-over. */
  base: number;
  /** Carried over from the days before: above 0 is what was short, below 0 what was extra. */
  carried: number;
  /** What this day asks for: base + carried, never below 0. */
  goal: number;
  reached: boolean;
  /** Carried over to the next day, with the same sign as `carried`. */
  balance: number;
}

export interface GoalProgress {
  /** The days that count, up to and including today. */
  days: DayGoal[];
  /** Days in a row with the goal reached. Today adds one once it is reached, and never breaks the streak. */
  streak: number;
  /** What the day after the last one starts with. */
  carried: number;
}

/**
 * The daily goal with carry-over: what a day falls short is added to the next day, what it has extra is taken off,
 * without a limit or a reset. A day's goal depends on earlier days only, so it does not move while logging that day.
 * `carriedIn` and `streakIn` are where the days before the first one ended.
 */
export function dayGoals(days: GoalDay[], today: string, carriedIn = 0, streakIn = 0): GoalProgress {
  let carried = carriedIn;
  let streak = streakIn;
  const out: DayGoal[] = [];
  for (const { date, total, base } of days) {
    if (base === null || date > today) continue;
    const goal = Math.max(0, base + carried);
    const reached = total >= goal;
    const balance = base + carried - total;
    out.push({ date, total, base, carried, goal, reached, balance });
    if (reached) streak++;
    else if (date < today) streak = 0;
    carried = balance;
  }
  return { days: out, streak, carried };
}

export function calculateStepPoints(steps: number): number {
  if (!(steps > 0)) return 0;
  return Math.round(steps / 100);
}

/** Gross energy estimate: MET × 3.5 × kg / 200 per minute. Null without a body weight. */
export function estimateKcal(met: number, minutes: number, bodyWeightKg: number | null | undefined): number | null {
  if (!bodyWeightKg || !(bodyWeightKg > 0) || !(met > 0) || !(minutes > 0)) return null;
  return Math.round(((met * 3.5 * bodyWeightKg) / 200) * minutes);
}

/** Duration of a gym workout in whole minutes, clamped so a forgotten "finish" can't count for hours. */
export function workoutDurationMinutes(startedAt: string | Date, finishedAt: string | Date): number {
  const ms = new Date(finishedAt).getTime() - new Date(startedAt).getTime();
  const minutes = Number.isFinite(ms) ? Math.round(ms / 60_000) : WORKOUT_MIN_MINUTES;
  return Math.min(WORKOUT_MAX_MINUTES, Math.max(WORKOUT_MIN_MINUTES, minutes));
}

// --- Dates and ISO weeks (Monday to Sunday, in Europe/Amsterdam) ---

const DAY_MS = 86_400_000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const WEEK_RE = /^(\d{4})-W(\d{2})$/;

const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

/** The calendar date (YYYY-MM-DD) in Amsterdam at this instant. */
export function localDate(instant: Date | string | number = new Date()): string {
  const parts = Object.fromEntries(dateFormat.formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const timeFormat = new Intl.DateTimeFormat('en-GB', { timeZone: TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

/** The clock time (HH:MM, 24 h) in Amsterdam at this instant. */
export function localTime(instant: Date | string | number = new Date()): string {
  const parts = Object.fromEntries(timeFormat.formatToParts(new Date(instant)).map((p) => [p.type, p.value]));
  return `${parts.hour}:${parts.minute}`;
}

export function isValidDate(date: string): boolean {
  const m = DATE_RE.exec(date);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

const toUtc = (date: string) => {
  const m = DATE_RE.exec(date)!;
  return Date.UTC(+m[1], +m[2] - 1, +m[3]);
};
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** ISO week id of a calendar date, e.g. 2026-W52. */
export function isoWeekOf(date: string): string {
  const ms = toUtc(date);
  const weekday = (new Date(ms).getUTCDay() + 6) % 7; // Monday = 0
  const thursday = ms + (3 - weekday) * DAY_MS;
  const year = new Date(thursday).getUTCFullYear();
  const week = Math.floor((thursday - Date.UTC(year, 0, 1)) / DAY_MS / 7) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

function mondayOfIsoWeek(year: number, week: number): string {
  const jan4 = Date.UTC(year, 0, 4);
  const weekday = (new Date(jan4).getUTCDay() + 6) % 7;
  return fromUtc(jan4 - weekday * DAY_MS + (week - 1) * 7 * DAY_MS);
}

export function isValidIsoWeek(week: string): boolean {
  const m = WEEK_RE.exec(week);
  if (!m || +m[2] < 1) return false;
  return isoWeekOf(mondayOfIsoWeek(+m[1], +m[2])) === week;
}

export interface WeekRange {
  /** ISO week id, e.g. 2026-W52. */
  week: string;
  /** Monday, YYYY-MM-DD. */
  start: string;
  /** Sunday, YYYY-MM-DD. */
  end: string;
}

/**
 * The ISO week (Monday–Sunday, Amsterdam) that contains the input: an ISO week id (2026-W52), a calendar date
 * (YYYY-MM-DD), or an instant (Date, or an ISO timestamp), which is first turned into the Amsterdam date.
 */
export function getWeekRange(input: string | Date = new Date()): WeekRange {
  let monday: string;
  if (typeof input === 'string' && WEEK_RE.test(input)) {
    if (!isValidIsoWeek(input)) throw new RangeError(`Invalid ISO week: ${input}`);
    const m = WEEK_RE.exec(input)!;
    monday = mondayOfIsoWeek(+m[1], +m[2]);
  } else {
    const date = typeof input === 'string' && DATE_RE.test(input) ? input : localDate(input);
    if (!isValidDate(date)) throw new RangeError(`Invalid date: ${String(input)}`);
    monday = addDays(date, -((new Date(toUtc(date)).getUTCDay() + 6) % 7));
  }
  return { week: isoWeekOf(monday), start: monday, end: addDays(monday, 6) };
}

/** The last `count` weeks, oldest first, ending with the week that contains `now`. */
export function lastWeeks(count: number, now: string | Date = new Date()): WeekRange[] {
  const current = getWeekRange(now);
  return Array.from({ length: count }, (_, i) => getWeekRange(addDays(current.start, -7 * (count - 1 - i))));
}

/** The seven dates of a week, Monday first. */
export function daysOf(range: WeekRange): string[] {
  return Array.from({ length: 7 }, (_, i) => addDays(range.start, i));
}

export interface WeekTotals {
  total: number;
  byGroup: Record<PointsGroup, number>;
  days: { date: string; total: number; byGroup: Record<PointsGroup, number> }[];
}

/** The daily goals of a week summary, up to and including today. */
export function weekGoals(
  summary: { days: { date: string; total: number }[]; goalBases?: (number | null)[]; carriedIn?: number; streakIn?: number },
  today: string,
): GoalProgress {
  // A summary cached on a device before the daily goal existed has no goals.
  const days = summary.days.map((d, i) => ({ date: d.date, total: d.total, base: summary.goalBases?.[i] ?? null }));
  return dayGoals(days, today, summary.carriedIn, summary.streakIn);
}

const emptyGroups = (): Record<PointsGroup, number> => ({ steps: 0, cardio: 0, strength: 0, other: 0 });

/** Adds up a week's stored points per day and per group. Entries outside the week are ignored. */
export function summarizeWeek(
  range: WeekRange,
  entries: { performedOn: string; points: number; category: ActivityCategory }[],
  steps: { date: string; points: number }[],
): WeekTotals {
  const days = daysOf(range).map((date) => ({ date, total: 0, byGroup: emptyGroups() }));
  const byDate = new Map(days.map((d) => [d.date, d]));
  const add = (date: string, group: PointsGroup, points: number) => {
    const day = byDate.get(date);
    if (!day) return;
    day.byGroup[group] += points;
    day.total += points;
  };
  for (const e of entries) add(e.performedOn, pointsGroupOf(e.category), e.points);
  for (const s of steps) add(s.date, 'steps', s.points);
  const byGroup = emptyGroups();
  for (const d of days) for (const g of POINTS_GROUPS) byGroup[g] += d.byGroup[g];
  return { total: days.reduce((a, d) => a + d.total, 0), byGroup, days };
}
