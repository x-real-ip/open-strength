import type { ActivityCategory, PointsGroup } from './activityPoints.ts';

// Shared types between server and web client.
// Keep this file free of runtime code so both sides can import it as types only.

/** Language of everything the user sees; English by default. */
export type Language = 'en' | 'nl';

export type Level = 'beginner' | 'intermediate' | 'advanced';
export type Goal = 'hypertrophy' | 'strength' | 'conditioning' | 'fat_loss';

export type Equipment =
  | 'barbell'
  | 'dumbbell'
  | 'machine'
  | 'cable'
  | 'kettlebell'
  | 'pullup_bar'
  | 'bench'
  | 'bands'
  | 'bodyweight';

/** How an exercise is loaded; decides which weight step applies. */
export type LoadType = 'barbell' | 'dumbbell' | 'machine' | 'cable' | 'kettlebell' | 'bodyweight';

export type MuscleGroup =
  | 'chest'
  | 'back'
  | 'shoulders'
  | 'quads'
  | 'hamstrings'
  | 'glutes'
  | 'biceps'
  | 'triceps'
  | 'calves'
  | 'core'
  // Only used by free-exercise-db exercises.
  | 'lower_back'
  | 'traps'
  | 'forearms'
  | 'adductors'
  | 'abductors'
  | 'neck';

export type MovementPattern =
  | 'horizontal_push'
  | 'vertical_push'
  | 'horizontal_pull'
  | 'vertical_pull'
  | 'squat'
  | 'lunge'
  | 'hinge'
  | 'chest_iso'
  | 'shoulder_iso'
  | 'rear_delt'
  | 'quad_iso'
  | 'hamstring_iso'
  | 'glute_iso'
  | 'calf'
  | 'biceps'
  | 'triceps'
  | 'core';

/** Smallest weight jump (kg) available per load type. */
export type Increments = Record<Exclude<LoadType, 'bodyweight'>, number>;

export interface Profile {
  name: string;
  age: number;
  heightCm: number;
  weightKg: number;
  level: Level;
  goal: Goal;
  /** Different training days (A, B, C, …) the program rotates through; not tied to the calendar. */
  trainingDays: number;
  sessionMinutes: number;
  /** Pair exercises that don't compete into supersets; off means straight sets everywhere. */
  supersets: boolean;
  equipment: Equipment[];
  limitations: string;
  increments: Increments;
  language: Language;
  updatedAt?: string;
}

export type ExerciseCategory = 'strength' | 'powerlifting' | 'olympic' | 'strongman' | 'plyometrics' | 'stretching' | 'cardio';
export type ExerciseLevel = 'beginner' | 'intermediate' | 'expert';
/** `curated`: hand-picked, with a Dutch guide. `free-exercise-db`: imported, English names and steps. */
export type ExerciseSource = 'curated' | 'free-exercise-db';

/** Any exercise in the library; only programmable ones can be part of a program. */
export interface LibraryExercise {
  id: string;
  name: string;
  primary: MuscleGroup;
  secondary: MuscleGroup[];
  /** All of these must be available to perform the exercise. */
  equipment: Equipment[];
  /** Equipment outside the profile list (medicine ball, foam roller, ...). */
  otherEquipment?: string;
  category: ExerciseCategory;
  level?: ExerciseLevel;
  compound: boolean;
  source: ExerciseSource;
  /** How to do it, in short steps. */
  steps: string[];
  /** Example photos: start and end position. */
  photos: string[];
  /** Set when the photos show a close variant instead of this exact exercise. */
  photoNote?: string;
  programmable: boolean;
  pattern?: MovementPattern;
  loadType?: LoadType;
  startFactor?: number;
  /** Shown next to the weight, e.g. "per hand". */
  weightNote?: string;
}

/** What the user has done with an exercise, from completed workouts. */
export interface ExerciseUsage {
  /** Completed workouts that included it. */
  sessions: number;
  sets: number;
  lastDone: string;
  /** Heaviest logged weight (kg; 0 for bodyweight work) and the best reps at that weight. */
  topWeight: number;
  topReps: number;
}

/** One body weight per day. */
export interface BodyWeightEntry {
  id: number;
  /** YYYY-MM-DD */
  date: string;
  weightKg: number;
}

export type ExercisePreference = 'favorite' | 'excluded';

/** Exercises the user marked: favourites go into programs where they fit, excluded ones never. */
export interface ExercisePreferences {
  favorites: string[];
  excluded: string[];
}

/** Result of marking an exercise; excluding one swaps it out of the active program. */
export interface PreferenceUpdate {
  preferences: ExercisePreferences;
  replaced: { day: string; from: string; to: string }[];
  /** Days where no alternative was available, so the excluded exercise is still in the program. */
  kept: string[];
}

/** An exercise programs may use: it has a movement pattern, a load type and a start weight. */
export interface ExerciseDef extends LibraryExercise {
  programmable: true;
  pattern: MovementPattern;
  loadType: LoadType;
  /** Rough working weight for a beginner as a fraction of body weight (per hand for dumbbells). */
  startFactor: number;
}

export type Decision = 'start' | 'increase' | 'hold' | 'decrease' | 'reps' | 'deload';

export interface Target {
  weight: number;
  repTargets: number[];
  decision: Decision;
  reason: string;
  updatedAt: string;
}

export interface ProgramExercise {
  id: number;
  exerciseId: string;
  name: string;
  primary: MuscleGroup;
  loadType: LoadType;
  weightNote?: string;
  position: number;
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  notes: string;
  increment: number;
  /** Superset label (A, B, …); neighbours with the same label are done back to back. */
  superset: string | null;
  target: Target | null;
}

export interface ProgramDay {
  id: number;
  dayIndex: number;
  name: string;
  focus: string;
  exercises: ProgramExercise[];
}

export interface Program {
  id: number;
  name: string;
  /**
   * A block is a number of rounds through all training days. Rounds are not weeks: you train as
   * often as you like and the next workout is always the next day in the rotation.
   */
  rounds: number;
  /** The round that is a deload (the last one), or null. */
  deloadRound: number | null;
  source: 'ai' | 'template';
  rationale: string;
  status: 'active' | 'archived';
  createdAt: string;
  days: ProgramDay[];
  completedWorkouts: number;
  /** rounds × training days. */
  totalWorkouts: number;
  /** Number of the next workout in the block (1-based; equals totalWorkouts once the block is done). */
  workoutNumber: number;
  /** Number of the first deload workout, or null without a deload. */
  deloadFrom: number | null;
  isComplete: boolean;
  /** Index in `days` of the next workout (days rotate: after the last day comes the first). */
  nextDayIndex: number;
}

/** One section about a program: its goal, how it was put together and why, for the program screen. */
export interface ProgramExplanation {
  title: string;
  text: string[];
  bullets?: string[];
}

export interface LoggedSet {
  setIndex: number;
  weight: number;
  reps: number;
  rir: number | null;
  /** False for a set marked as skipped: it counts nowhere (volume, records, progression). */
  completed: boolean;
}

export interface PreviousSession {
  date: string;
  sets: { weight: number; reps: number; rir: number | null }[];
}

export interface WorkoutExercise {
  programExerciseId: number;
  exerciseId: string;
  name: string;
  primary: MuscleGroup;
  loadType: LoadType;
  weightNote?: string;
  increment: number;
  sets: number;
  repMin: number;
  repMax: number;
  restSeconds: number;
  notes: string;
  superset: string | null;
  targetWeight: number;
  repTargets: number[];
  decision: Decision;
  reason: string;
  previous: PreviousSession | null;
  logged: LoggedSet[];
}

export interface Workout {
  id: number;
  programId: number;
  programDayId: number;
  dayName: string;
  status: 'in_progress' | 'completed';
  startedAt: string;
  finishedAt: string | null;
  /** Round of the block this workout belongs to. */
  round: number;
  isDeload: boolean;
  exercises: WorkoutExercise[];
}

export interface ExerciseOutcome {
  programExerciseId: number;
  exerciseId: string;
  name: string;
  decision: Decision;
  fromWeight: number;
  nextWeight: number;
  repTargets: number[];
  reason: string;
  weightNote?: string;
  sets: { weight: number; reps: number; rir: number | null }[];
  skippedSets: number;
  newRecords: string[];
}

export interface WorkoutSummary {
  workoutId: number;
  dayName: string;
  durationMinutes: number;
  totalSets: number;
  totalVolume: number;
  outcomes: ExerciseOutcome[];
}

export interface TodayResponse {
  hasProfile: boolean;
  program: Pick<Program, 'id' | 'name' | 'rounds' | 'deloadRound' | 'totalWorkouts' | 'workoutNumber' | 'deloadFrom' | 'isComplete' | 'completedWorkouts'> | null;
  nextDay: ProgramDay | null;
  isDeload: boolean;
  inProgressWorkoutId: number | null;
  lastWorkout: { id: number; dayName: string; finishedAt: string } | null;
  workoutsThisWeek: number;
  stalled: { exerciseId: string; name: string; sessions: number }[];
}

export interface StatsResponse {
  totals: { workouts: number; sets: number; volumeKg: number; firstWorkout: string | null };
  weekly: { weekStart: string; workouts: number; sets: number; volumeKg: number }[];
  muscles: { muscle: MuscleGroup; setsPerWeekRecent: number; setsPerWeekPrevious: number }[];
  records: { exerciseId: string; name: string; bestWeight: number; bestWeightReps: number; bestE1rm: number; date: string }[];
  exercises: { exerciseId: string; name: string; sessions: number; firstE1rm: number; lastE1rm: number }[];
}

export interface ExerciseHistory {
  exerciseId: string;
  name: string;
  sessions: {
    date: string;
    isDeload: boolean;
    topWeight: number;
    totalReps: number;
    bestReps: number;
    e1rm: number;
    volume: number;
    sets: { weight: number; reps: number; rir: number | null }[];
  }[];
}

export interface CoachMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export type AuthMode = 'none' | 'password' | 'proxy' | 'oidc';

export interface AppInfo {
  aiConfigured: boolean;
  aiProvider: string;
  aiModel: string;
  authMode: AuthMode;
  authRequired: boolean;
  authenticated: boolean;
  user: { username: string; email?: string; name?: string } | null;
  oidcProviderName: string;
  version: string;
  /** The profile's language (English until a profile says otherwise). */
  language: Language;
  /** Linked with Open Nutrilog: your weight comes from there and can't be entered here. */
  nutrilogLinked: boolean;
}

export type AiProviderId = 'anthropic' | 'openai';
export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type AiFeature = 'program' | 'coach' | 'test';

/** AI settings as the settings page sees them. The API key itself is never sent to the browser. */
export interface AiSettingsView {
  provider: AiProviderId;
  model: string;
  /** Only for OpenAI-compatible servers (Ollama, LM Studio, ...); empty means the provider default. */
  baseUrl: string;
  /** Where the key comes from: saved in the app, the server environment, or nowhere. */
  keySource: 'app' | 'env' | null;
  /** Last characters of the key, e.g. "…a1b2". */
  keyHint: string | null;
  /** null means: let the model use its own default. */
  coachEffort: Effort | null;
  programEffort: Effort | null;
  /** Stop AI calls once this month's estimated cost reaches this (USD). null means no limit. */
  monthlyBudgetUsd: number | null;
  configured: boolean;
  /** Known Claude models with their list price per million tokens. */
  models: { id: string; label: string; inputUsd: number; outputUsd: number }[];
}

export interface AiSettingsUpdate {
  provider?: AiProviderId;
  model?: string;
  baseUrl?: string;
  /** A new key, or null to remove the key saved in the app (the server key then applies again). */
  apiKey?: string | null;
  coachEffort?: Effort | null;
  programEffort?: Effort | null;
  monthlyBudgetUsd?: number | null;
}

export interface AiUsageEntry {
  id: number;
  createdAt: string;
  feature: AiFeature;
  model: string;
  inputTokens: number;
  outputTokens: number;
  /** Estimated from the list price; null when the price is unknown (e.g. a local model). */
  costUsd: number | null;
  ok: boolean;
  error: string | null;
}

export interface AiUsageSummary {
  month: { start: string; calls: number; inputTokens: number; outputTokens: number; costUsd: number; failed: number };
  previousMonthCostUsd: number;
  budgetUsd: number | null;
  byFeature: { feature: AiFeature; calls: number; costUsd: number; inputTokens: number; outputTokens: number }[];
  daily: { day: string; costUsd: number; calls: number }[];
  recent: AiUsageEntry[];
  /** True when some calls used a model without a known price. */
  hasUnpricedCalls: boolean;
}

/** The link with Open Nutrilog, for the PWA (GET /api/linked/nutrition). */
export interface LinkedNutrition {
  status: 'off' | 'ok' | 'unreachable';
  phase: {
    phase: 'cut' | 'maintain' | 'bulk';
    ratePctPerWeek: number;
    estimatedTdee: number | null;
    proteinGPerKg: number;
    avgProteinGPerKg14d: number | null;
    avgEnergyBalance14d: number | null;
    loggedDays14d: number;
  } | null;
  /** Today's food against its target; null without one. */
  today: { kcal: number; proteinG: number; targetKcal: number; targetProteinG: number } | null;
  facts: string | null;
  clash: string | null;
  /** exerciseId → a plain-language note when eating explains a stall. */
  stallNotes: Record<string, string>;
}

// --- Activity points (see shared/activityPoints.ts) ---

export interface ActivityType {
  id: number;
  /** Code in the 2024 Adult Compendium; null for the user's own activities. */
  compendiumCode: string | null;
  /** English, also in Dutch: the Compendium wording. */
  name: string;
  category: ActivityCategory;
  met: number;
  source: 'compendium_2024' | 'custom';
  isActive: boolean;
  sortOrder: number;
  /** Last day this type was logged, for "recently used" at the top. */
  lastUsedOn: string | null;
}

export interface ActivityLog {
  id: number;
  activityTypeId: number;
  name: string;
  category: ActivityCategory;
  performedOn: string;
  durationMin: number;
  metSnapshot: number;
  points: number;
  /** Gross estimate from the profile weight; null without one. */
  kcal: number | null;
  source: 'manual' | 'workout';
  workoutSessionId: number | null;
  durationOverridden: boolean;
  clientId: string | null;
  note: string;
}

export interface DailySteps {
  date: string;
  steps: number;
  points: number;
  /** Typed in, or read from Home Assistant. Typed in wins for that day. */
  source?: StepsSource;
}

export type StepsSource = 'manual' | 'home_assistant';

/** The link with Home Assistant for the daily step total, as the app shows it (the token never leaves the server). */
export interface HomeAssistantView {
  url: string;
  stepsEntity: string;
  tokenSet: boolean;
  linked: boolean;
  lastSync: { at: string; ok: boolean; message: string | null; updated: number } | null;
}

export interface ActivityDay {
  date: string;
  total: number;
  byGroup: Record<PointsGroup, number>;
}

export interface ActivityWeekSummary {
  week: string;
  start: string;
  end: string;
  total: number;
  byGroup: Record<PointsGroup, number>;
  days: ActivityDay[];
  entries: ActivityLog[];
  steps: DailySteps[];
  /** Profile weight used for kcal, if any. */
  bodyWeightKg: number | null;
  /** The daily goal per day, Monday first; null for days before the goal started counting. See dayGoals. */
  goalBases: (number | null)[];
  /** Carried over from before this week: above 0 is short, below 0 is extra. */
  carriedIn: number;
  /** Days in a row with the goal reached, right before this week. */
  streakIn: number;
}

export interface ActivityHistoryWeek {
  week: string;
  start: string;
  points: number;
}

/** An activity and duration logged by hand recently: a one-tap shortcut on Today. */
export interface ActivityShortcut {
  activityTypeId: number;
  durationMin: number;
}

export interface ActivitySettings {
  /** Points per day; what a day is short or has extra carries over to the next. */
  dailyPointsGoal: number;
  /** Activity type a finished gym workout is logged as. */
  defaultWorkoutActivityTypeId: number;
  /** Push in the evening when today's goal is not reached yet. */
  reminder: boolean;
  /** When that reminder goes out, HH:MM in Amsterdam time. */
  reminderTime: string;
  /** Push once a week when the goal is reached. */
  goalPush: boolean;
}
