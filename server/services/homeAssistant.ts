// The daily step total from Home Assistant. Optional: set it up under Profile with the URL, a long-lived access token
// and a sensor that counts the day's steps and starts again at midnight (the Companion app's "Daily steps" sensor).
//
// Every 15 minutes, and when Today opens, the server reads the sensor's history for the last 7 days and stores the
// last value of each day. A total typed in by hand wins for that day; Home Assistant only fills and updates its own
// days. Data goes one way: nothing is written to Home Assistant. The token stays on the server.
import type { HomeAssistantView } from '../../shared/types.ts';
import { addDays, localDate } from '../../shared/activityPoints.ts';
import { getSetting, nowIso, run } from '../db.ts';
import { pick, UserError, type Lang, type Localized } from '../i18n.ts';
import { putImportedSteps } from './activity.ts';

const SETTINGS_KEY = 'home_assistant';
const TIMEOUT_MS = 8000;
/** Days read back on every sync, today included: a phone that was offline for a few days catches up. */
export const SYNC_DAYS = 7;
const MAX_STEPS = 200_000;
export const ENTITY_RE = /^sensor\.[a-z0-9_]+$/;

interface Stored {
  url: string;
  token: string;
  stepsEntity: string;
  lastSync: { at: string; ok: boolean; message: Localized | null; updated: number } | null;
}

async function load(): Promise<Stored | null> {
  try {
    const raw = await getSetting(SETTINGS_KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

async function store(value: Stored | null): Promise<void> {
  if (!value) await run('DELETE FROM settings WHERE key = $1', [SETTINGS_KEY]);
  else await run('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [SETTINGS_KEY, JSON.stringify(value)]);
}

const isLinked = (s: Stored | null): s is Stored => Boolean(s?.url && s.token && s.stepsEntity);

export async function homeAssistantView(lang: Lang): Promise<HomeAssistantView> {
  const s = await load();
  const last = s?.lastSync ?? null;
  return {
    url: s?.url ?? '',
    stepsEntity: s?.stepsEntity ?? '',
    tokenSet: Boolean(s?.token),
    linked: isLinked(s),
    lastSync: last && { ...last, message: last.message ? pick(last.message, lang) : null },
  };
}

export interface HomeAssistantInput {
  url?: string;
  /** Leave out to keep the stored token. */
  token?: string;
  stepsEntity?: string;
}

export async function saveHomeAssistant(input: HomeAssistantInput): Promise<void> {
  const current = await load();
  const next: Stored = {
    url: (input.url ?? current?.url ?? '').replace(/\/+$/, ''),
    token: input.token ?? current?.token ?? '',
    stepsEntity: input.stepsEntity ?? current?.stepsEntity ?? '',
    lastSync: null,
  };
  await store(next);
  lastAttempt = 0;
}

export async function unlinkHomeAssistant(): Promise<void> {
  await store(null);
}

/** One call to Home Assistant's REST API; errors become messages the user can act on. */
async function haGet<T>(s: Stored, path: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${s.url}${path}`, {
      headers: { authorization: `Bearer ${s.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new UserError(502, `Home Assistant is not reachable (${(err as Error).message})`, `Home Assistant is niet bereikbaar (${(err as Error).message})`);
  }
  if (res.status === 401 || res.status === 403) throw new UserError(502, 'Home Assistant refused the token', 'Home Assistant weigert het token');
  if (res.status === 404) throw new UserError(502, `Home Assistant does not know ${s.stepsEntity}`, `Home Assistant kent ${s.stepsEntity} niet`);
  if (!res.ok) throw new UserError(502, `Home Assistant answered ${res.status}`, `Home Assistant antwoordde ${res.status}`);
  return (await res.json()) as T;
}

/** Check the link: the sensor's current state. */
export async function testHomeAssistant(): Promise<{ state: string; unit: string | null; name: string | null }> {
  const s = await load();
  if (!isLinked(s)) throw new UserError(400, 'Fill in the URL, token and sensor first', 'Vul eerst de URL, het token en de sensor in');
  const state = await haGet<{ state: string; attributes?: { unit_of_measurement?: string; friendly_name?: string } }>(s, `/api/states/${s.stepsEntity}`);
  return { state: state.state, unit: state.attributes?.unit_of_measurement ?? null, name: state.attributes?.friendly_name ?? null };
}

/**
 * The last value of each day from the sensor's history, for the days from `first` to `last` (Amsterdam dates).
 * A day counts the states that changed on that day; the state at the start of the period is attributed to the
 * day before `first`, which is left out.
 */
export function dailyTotals(history: { state: string; last_changed: string }[], first: string, last: string): Map<string, number> {
  const totals = new Map<string, number>();
  const sorted = [...history].sort((a, b) => Date.parse(a.last_changed) - Date.parse(b.last_changed));
  for (const h of sorted) {
    const value = Number(h.state);
    if (h.state === '' || !Number.isFinite(value) || value < 0) continue; // unavailable, unknown
    const date = localDate(h.last_changed);
    if (date < first || date > last) continue;
    totals.set(date, Math.min(MAX_STEPS, Math.round(value)));
  }
  return totals;
}

export interface SyncResult {
  linked: boolean;
  updated: number;
}

/** Read the last days from Home Assistant and store their totals. Never throws; the outcome is kept for Profile. */
export async function syncSteps(now: Date = new Date()): Promise<SyncResult> {
  const s = await load();
  if (!isLinked(s)) return { linked: false, updated: 0 };
  lastAttempt = Date.now();
  const today = localDate(now);
  const first = addDays(today, -(SYNC_DAYS - 1));
  // Start well before the first day: the state at the start belongs to an earlier day and is dropped.
  const start = new Date(Date.parse(`${addDays(first, -1)}T00:00:00Z`) - 3 * 3_600_000).toISOString();
  let updated = 0;
  let lastSync: Stored['lastSync'];
  try {
    const query = new URLSearchParams({ end_time: now.toISOString(), filter_entity_id: s.stepsEntity, significant_changes_only: '0' });
    const history = await haGet<{ state: string; last_changed: string }[][]>(s, `/api/history/period/${start}?${query}&minimal_response&no_attributes`);
    for (const [date, steps] of dailyTotals(history[0] ?? [], first, today)) {
      if (steps > 0 && (await putImportedSteps(date, steps))) updated++;
    }
    lastSync = { at: nowIso(), ok: true, message: null, updated };
  } catch (err) {
    const message = err instanceof UserError ? err.text : { en: (err as Error).message, nl: (err as Error).message };
    lastSync = { at: nowIso(), ok: false, message, updated: 0 };
  }
  // Store the outcome unless the link was changed or removed in the meantime.
  const latest = await load();
  if (latest && latest.url === s.url && latest.stepsEntity === s.stepsEntity && latest.token === s.token) await store({ ...latest, lastSync });
  return { linked: true, updated };
}

let lastAttempt = 0;

/** Sync unless it happened less than `minIntervalMs` ago: for Today opening, which may happen often. */
export async function syncStepsIfDue(minIntervalMs: number): Promise<SyncResult> {
  if (Date.now() - lastAttempt < minIntervalMs) return { linked: isLinked(await load()), updated: 0 };
  return syncSteps();
}

let timer: NodeJS.Timeout | null = null;

export function startStepsSync(log: (msg: string) => void): void {
  if (timer) return;
  const tick = () =>
    syncSteps()
      .then((r) => r.updated && log(`Home Assistant: ${r.updated} day(s) of steps updated`))
      .catch((err: Error) => log(`Home Assistant: ${err.message}`));
  timer = setInterval(tick, 15 * 60_000);
  timer.unref();
  void tick();
}

export function stopStepsSync(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
