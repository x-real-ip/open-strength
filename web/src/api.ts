import type {
  ActivityHistoryWeek,
  ActivityLog,
  ActivitySettings,
  ActivityShortcut,
  ActivityType,
  ActivityWeekSummary,
  HomeAssistantView,
  AiSettingsUpdate,
  AiSettingsView,
  AiUsageSummary,
  AppInfo,
  BodyWeightEntry,
  CoachMessage,
  ExerciseDef,
  ExerciseHistory,
  ExercisePreference,
  ExercisePreferences,
  ExerciseUsage,
  Language,
  LibraryExercise,
  LinkedNutrition,
  PreferenceUpdate,
  Profile,
  Program,
  ProgramExplanation,
  StatsResponse,
  TodayResponse,
  Workout,
  WorkoutSummary,
} from '@shared/types.ts';
import {
  activityOpKey,
  activityOpsAll,
  deleteActivityOp,
  deletePending,
  getActivityOp,
  getPending,
  keyOf,
  pendingAll,
  putActivityOp,
  putPending,
  type ActivityEntryBody,
  type ActivityOp,
  type PendingSet,
} from './offlineStore.ts';
import { t } from './i18n.ts';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new ApiError(t('No connection to the server', 'Geen verbinding met de server'), 0);
  }
  if (res.status === 401) window.dispatchEvent(new Event('open-strength:unauthorized'));
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(data?.error ?? t(`Request failed (${res.status})`, `Verzoek mislukt (${res.status})`), res.status);
  return data as T;
}

/** Changes to a finished workout: listed exercises get exactly these sets. */
export interface WorkoutEdit {
  startedAt?: string;
  finishedAt?: string;
  exercises: { programExerciseId: number; sets: { weight: number; reps: number; rir: number | null; completed: boolean }[] }[];
}

export const api = {
  info: () => request<AppInfo>('GET', '/api/info'),
  login: (password: string) => request<{ ok: true }>('POST', '/api/auth/login', { password }),
  logout: () => request<{ ok: true; redirect: string | null }>('POST', '/api/auth/logout'),

  exercises: (lang: Language) => request<LibraryExercise[]>('GET', `/api/exercises?lang=${lang}`),
  profile: () => request<{ profile: Profile | null }>('GET', '/api/profile'),
  saveProfile: (p: Profile) => request<{ profile: Profile }>('PUT', '/api/profile', p),

  today: () => request<TodayResponse>('GET', '/api/today'),
  activeProgram: () => request<{ program: Program | null; explanation: ProgramExplanation[] }>('GET', '/api/programs/active'),
  generateProgram: (opts: { instructions?: string; useAi?: boolean; basedOnCurrent?: boolean }) =>
    request<{ program: Program; notice: string | null }>('POST', '/api/programs/generate', opts),
  preferences: () => request<ExercisePreferences>('GET', '/api/exercise-preferences'),
  setPreference: (exerciseId: string, preference: ExercisePreference | null) =>
    request<PreferenceUpdate>('PUT', '/api/exercise-preferences', { exerciseId, preference }),
  alternatives: (peId: number) => request<{ alternatives: ExerciseDef[] }>('GET', `/api/program-exercises/${peId}/alternatives`),
  replaceExercise: (peId: number, exerciseId: string) => request<{ program: Program }>('POST', `/api/program-exercises/${peId}/replace`, { exerciseId }),
  setWeight: (peId: number, weight: number) => request<{ program: Program }>('PUT', `/api/program-exercises/${peId}/weight`, { weight }),

  reorderDay: (dayId: number, order: number[]) => request<{ program: Program }>('PUT', `/api/program-days/${dayId}/order`, { order }),

  startWorkout: (programDayId: number) => request<{ workout: Workout }>('POST', '/api/workouts', { programDayId }),
  workout: (id: number) => request<{ workout: Workout }>('GET', `/api/workouts/${id}`),
  reorderWorkout: (id: number, order: number[], program: boolean) => request<{ workout: Workout }>('PUT', `/api/workouts/${id}/order`, { order, program }),
  deleteSet: (id: number, peId: number, setIndex: number) => request<{ ok: true }>('DELETE', `/api/workouts/${id}/sets/${peId}/${setIndex}`),
  finishWorkout: (id: number) => request<{ summary: WorkoutSummary }>('POST', `/api/workouts/${id}/finish`),
  editWorkout: (id: number, body: WorkoutEdit) => request<{ summary: WorkoutSummary }>('PUT', `/api/workouts/${id}`, body),
  summary: (id: number) => request<{ summary: WorkoutSummary }>('GET', `/api/workouts/${id}/summary`),
  discardWorkout: (id: number) => request<{ ok: true }>('DELETE', `/api/workouts/${id}`),
  workouts: () =>
    request<{ workouts: { id: number; dayName: string; startedAt: string; finishedAt: string; isDeload: boolean; sets: number; volume: number }[] }>(
      'GET',
      '/api/workouts',
    ),

  stats: () => request<StatsResponse>('GET', '/api/stats'),
  bodyWeights: () => request<{ entries: BodyWeightEntry[] }>('GET', '/api/body-weights'),
  logBodyWeight: (weightKg: number, date: string) => request<{ entries: BodyWeightEntry[] }>('POST', '/api/body-weights', { weightKg, date }),
  deleteBodyWeight: (id: number) => request<{ entries: BodyWeightEntry[] }>('DELETE', `/api/body-weights/${id}`),
  pushKey: () => request<{ publicKey: string }>('GET', '/api/push/key'),
  pushSubscribe: (sub: PushSubscriptionJSON) => request<{ ok: true }>('POST', '/api/push/subscriptions', sub),
  pushUnsubscribe: (endpoint: string) => request<{ ok: true }>('DELETE', '/api/push/subscriptions', { endpoint }),
  pushTest: () => request<{ sent: number }>('POST', '/api/push/test'),
  exerciseUsage: () => request<Record<string, ExerciseUsage>>('GET', '/api/stats/exercise-usage'),
  exerciseHistory: (exerciseId: string) => request<ExerciseHistory>('GET', `/api/stats/exercises/${encodeURIComponent(exerciseId)}`),

  coachMessages: () => request<{ messages: CoachMessage[] }>('GET', '/api/coach/messages'),
  sendCoach: (content: string) => request<{ messages: CoachMessage[] }>('POST', '/api/coach/messages', { content }),
  clearCoach: () => request<{ ok: true }>('DELETE', '/api/coach/messages'),

  importJson: (data: unknown) => request<{ ok: true }>('POST', '/api/import/json', data),

  aiSettings: () => request<AiSettingsView>('GET', '/api/settings/ai'),
  saveAiSettings: (update: AiSettingsUpdate) => request<AiSettingsView>('PUT', '/api/settings/ai', update),
  testAi: () => request<{ ok: true; reply: string; ms: number }>('POST', '/api/settings/ai/test'),
  usage: () => request<AiUsageSummary>('GET', '/api/usage'),
  linkedNutrition: () => request<LinkedNutrition>('GET', '/api/linked/nutrition'),

  // Activity points. Reads fall back to the last copy on this device when offline; logging goes through the
  // activity queue below.
  activityTypes: (all = false) => cached(`types:${all}`, () => request<{ types: ActivityType[] }>('GET', `/api/activity-types${all ? '?all=true' : ''}`)),
  createActivityType: (body: { name: string; category: string; met: number }) => request<{ type: ActivityType }>('POST', '/api/activity-types', body),
  updateActivityType: (id: number, body: Partial<{ name: string; category: string; met: number; isActive: boolean }>) =>
    request<{ type: ActivityType }>('PATCH', `/api/activity-types/${id}`, body),
  activitySummary: (week?: string) =>
    cached(`summary:${week ?? 'current'}`, () => request<{ summary: ActivityWeekSummary }>('GET', `/api/activity/summary${week ? `?week=${week}` : ''}`)),
  activityHistory: (weeks = 12) => cached(`history:${weeks}`, () => request<{ weeks: ActivityHistoryWeek[] }>('GET', `/api/activity/history?weeks=${weeks}`)),
  homeAssistant: () => request<HomeAssistantView>('GET', '/api/home-assistant'),
  saveHomeAssistant: (body: { url?: string; token?: string; stepsEntity?: string }) => request<HomeAssistantView>('PUT', '/api/home-assistant', body),
  unlinkHomeAssistant: () => request<HomeAssistantView>('DELETE', '/api/home-assistant'),
  testHomeAssistant: () => request<{ state: string; unit: string | null; name: string | null }>('POST', '/api/home-assistant/test'),
  syncSteps: (force = false) => request<{ linked: boolean; updated: number }>('POST', '/api/home-assistant/sync', { force }),
  activityShortcuts: () => cached('shortcuts', () => request<{ shortcuts: ActivityShortcut[] }>('GET', '/api/activity/shortcuts')),
  activitySettings: () => cached('settings', () => request<ActivitySettings>('GET', '/api/activity/settings')),
  saveActivitySettings: (body: Partial<ActivitySettings>) => request<ActivitySettings>('PUT', '/api/activity/settings', body),
};

// Last good answer per activity read, so the activity screens open without a connection.
const READ_CACHE_KEY = 'overload.activityCache';

function readCache(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(READ_CACHE_KEY) ?? '{}') ?? {};
  } catch {
    return {}; // unreadable: start empty
  }
}

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  try {
    const value = await load();
    try {
      // Read again now: a screen loads several of these at once, and each must keep what the others stored.
      localStorage.setItem(READ_CACHE_KEY, JSON.stringify({ ...readCache(), [key]: value }));
    } catch {
      /* full or blocked: only the offline copy is missed */
    }
    return value;
  } catch (err) {
    const store = readCache();
    if (err instanceof ApiError && err.status === 0 && key in store) return store[key] as T;
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Set sync queue. Logged sets are saved on the device first (IndexedDB, see
// offlineStore.ts) and pushed to the server; failed pushes stay queued and are retried,
// so a bad gym connection loses nothing.

export type { PendingSet };

export function pendingCount(): number {
  return pendingAll().length;
}

export function pendingFor(workoutId: number): PendingSet[] {
  return pendingAll().filter((s) => s.workoutId === workoutId);
}

let flushing: Promise<void> | null = null;

export function flushQueue(): Promise<void> {
  if (flushing) return flushing;
  flushing = (async () => {
    for (const s of pendingAll()) {
      const key = keyOf(s);
      try {
        const { workoutId, ...body } = s;
        await request('PUT', `/api/workouts/${workoutId}/sets`, body);
        // Only remove if it wasn't changed again while we were sending.
        if (JSON.stringify(getPending(key)) === JSON.stringify(s)) await deletePending(key);
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401) {
          // The server rejected it for good (e.g. workout discarded); drop it.
          await deletePending(key);
          continue;
        }
        break; // offline or server error: keep everything, retry later
      }
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// ---------------------------------------------------------------------------
// Activity queue: new entries, edits, deletes and step totals are saved on the device first and sent in order.

let activitySeq = Date.now();
const nextSeq = () => ++activitySeq;

function newClientId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** An entry is either on the server (id) or only on this device so far (clientId). */
export type ActivityRef = { id: number } | { clientId: string };

export function activityPendingCount(): number {
  return activityOpsAll().length;
}

export async function logActivity(body: ActivityEntryBody): Promise<void> {
  await putActivityOp({ kind: 'create', seq: nextSeq(), clientId: newClientId(), body });
  void flushActivity();
}

export async function editActivity(ref: ActivityRef, patch: Partial<ActivityEntryBody>): Promise<void> {
  if ('clientId' in ref) {
    const op = getActivityOp(`create:${ref.clientId}`);
    if (op?.kind === 'create') await putActivityOp({ ...op, body: { ...op.body, ...patch } });
  } else {
    const prev = getActivityOp(`update:${ref.id}`);
    await putActivityOp({ kind: 'update', seq: prev?.seq ?? nextSeq(), id: ref.id, body: { ...(prev?.kind === 'update' ? prev.body : {}), ...patch } });
  }
  void flushActivity();
}

export async function removeActivity(ref: ActivityRef): Promise<void> {
  if ('clientId' in ref) {
    await deleteActivityOp(`create:${ref.clientId}`);
    return;
  }
  await deleteActivityOp(`update:${ref.id}`);
  await putActivityOp({ kind: 'delete', seq: nextSeq(), id: ref.id });
  void flushActivity();
}

export async function setSteps(date: string, steps: number): Promise<void> {
  await putActivityOp({ kind: 'steps', seq: nextSeq(), date, steps });
  void flushActivity();
}

function sendActivityOp(op: ActivityOp): Promise<{ entry?: ActivityLog }> {
  switch (op.kind) {
    case 'create':
      return request('POST', '/api/activity-logs', { ...op.body, clientId: op.clientId });
    case 'update':
      return request('PATCH', `/api/activity-logs/${op.id}`, op.body);
    case 'delete':
      return request('DELETE', `/api/activity-logs/${op.id}`);
    case 'steps':
      return request('PUT', `/api/steps/${op.date}`, { steps: op.steps });
  }
}

let flushingActivity: Promise<void> | null = null;

export function flushActivity(): Promise<void> {
  if (flushingActivity) return flushingActivity;
  flushingActivity = (async () => {
    let sent = false;
    for (const op of activityOpsAll()) {
      const key = activityOpKey(op);
      try {
        const res = await sendActivityOp(op);
        sent = true;
        const now = getActivityOp(key);
        if (JSON.stringify(now) === JSON.stringify(op)) await deleteActivityOp(key);
        else if (op.kind === 'create' && now?.kind === 'create' && res.entry) {
          // Edited while it was on its way: the server has the first version, so send the edit as an update.
          await deleteActivityOp(key);
          await putActivityOp({ kind: 'update', seq: now.seq, id: res.entry.id, body: now.body });
        } else if (op.kind === 'create' && !now && res.entry) {
          // Removed while it was on its way: the server has it by now, so remove it there too.
          await putActivityOp({ kind: 'delete', seq: nextSeq(), id: res.entry.id });
        }
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401) {
          await deleteActivityOp(key); // rejected for good (e.g. already deleted)
          continue;
        }
        break; // offline or server error: keep the rest in order, retry later
      }
    }
    if (sent) window.dispatchEvent(new Event('open-strength:activity-synced'));
  })().finally(() => {
    flushingActivity = null;
  });
  return flushingActivity;
}

export async function queueSet(s: PendingSet): Promise<void> {
  await putPending(s);
  return flushQueue();
}

export function dropQueuedSet(workoutId: number, programExerciseId: number, setIndex: number) {
  void deletePending(keyOf({ workoutId, programExerciseId, setIndex }));
}

window.addEventListener('online', () => {
  void flushQueue();
  void flushActivity();
});
setInterval(() => {
  if (pendingCount() > 0) void flushQueue();
  if (activityPendingCount() > 0) void flushActivity();
}, 15_000);
