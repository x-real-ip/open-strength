// Push notifications about movement: an evening reminder when the week is behind the pace for the goal, and one
// notification a week when the goal is reached. They go to every device that turned notifications on (push.ts).
//
// A timer calls activityPushTick every minute (index.ts). What was already sent is kept in the settings table, so
// a restart never sends the same notification twice. One replica, like the rest timer.
import { behindPace, getWeekRange, localDate, localTime, minutesForPoints } from '../../shared/activityPoints.ts';
import { getSetting, one, run } from '../db.ts';
import { langOf } from '../i18n.ts';
import { getActivitySettings, recentShortcuts, weekSummary } from './activity.ts';
import { getProfile } from './profile.ts';
import { pushAll } from './push.ts';

const STATE_KEY = 'activity_push';
/** After this long past the reminder time the reminder is skipped for the day (e.g. the server was down). */
const REMINDER_WINDOW_MIN = 180;
/** Suggested when nothing was logged by hand yet: Compendium 17160, walking for pleasure (3.5 MET). */
const FALLBACK_CODE = '17160';

interface PushState {
  /** Date (YYYY-MM-DD) the reminder was last handled: sent, or not needed. */
  reminderOn: string | null;
  /** ISO week the goal notification went out for. */
  goalWeek: string | null;
}

async function readState(): Promise<PushState | null> {
  try {
    const raw = await getSetting(STATE_KEY);
    return raw ? (JSON.parse(raw) as PushState) : null;
  } catch {
    return null;
  }
}

async function writeState(state: PushState): Promise<void> {
  await run('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [STATE_KEY, JSON.stringify(state)]);
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** The activity to suggest: the one logged by hand most recently, or walking. */
async function suggestion(): Promise<{ name: string; met: number }> {
  const [recent] = await recentShortcuts(1);
  const row = recent
    ? await one<{ name: string; met: number }>('SELECT name, met::float AS met FROM activity_types WHERE id = $1', [recent.activityTypeId])
    : await one<{ name: string; met: number }>('SELECT name, met::float AS met FROM activity_types WHERE compendium_code = $1', [FALLBACK_CODE]);
  return row ?? { name: 'Walking', met: 3.5 };
}

export type SentPush = { kind: 'goal' | 'reminder'; title: string; body: string };

/** Check the week and send what is due. Returns what was sent (for tests and logs). */
export async function activityPushTick(now: Date = new Date()): Promise<SentPush[]> {
  const settings = await getActivitySettings();
  if (!settings.reminder && !settings.goalPush) return [];
  const lang = langOf(await getProfile());
  const fmt = (n: number) => n.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB');
  const today = localDate(now);
  const week = getWeekRange(now).week;
  const summary = await weekSummary(now);
  const reached = summary.total >= summary.goal;
  const stored = await readState();
  // First run: a goal already reached this week is not news, so it is not pushed.
  const state: PushState = stored ? { ...stored } : { reminderOn: null, goalWeek: reached ? week : null };
  const sent: SentPush[] = [];

  if (settings.goalPush && reached && state.goalWeek !== week) {
    state.goalWeek = week;
    const streak = summary.streakBefore + 1;
    const title = lang === 'nl' ? 'Weekdoel gehaald' : 'Weekly goal reached';
    const body =
      lang === 'nl'
        ? `${fmt(summary.total)} punten deze week.${streak > 1 ? ` Al ${streak} weken op rij.` : ''}`
        : `${fmt(summary.total)} points this week.${streak > 1 ? ` That's ${streak} weeks in a row.` : ''}`;
    await pushAll({ title, body, tag: 'activity-goal' });
    sent.push({ kind: 'goal', title, body });
  }

  const sinceReminder = minutesOf(localTime(now)) - minutesOf(settings.reminderTime);
  if (settings.reminder && state.reminderOn !== today && sinceReminder >= 0) {
    state.reminderOn = today;
    const dayOfWeek = summary.days.findIndex((d) => d.date === today) + 1;
    if (sinceReminder <= REMINDER_WINDOW_MIN && !reached && behindPace(summary.total, summary.goal, dayOfWeek)) {
      const left = summary.goal - summary.total;
      const daysLeft = 8 - dayOfWeek;
      // Enough today to be back on an even pace for the rest of the week.
      const perDay = Math.ceil(left / daysLeft);
      const { name, met } = await suggestion();
      const minutes = minutesForPoints(met, perDay);
      const title = lang === 'nl' ? 'Tijd om te bewegen' : 'Time to move';
      const body =
        lang === 'nl'
          ? `Nog ${fmt(left)} punten deze week. Vandaag zo'n ${fmt(perDay)} houdt je op schema, bijvoorbeeld ${minutes} min ${name}.`
          : `${fmt(left)} points to go this week. About ${fmt(perDay)} today keeps you on track, for example ${minutes} min ${name}.`;
      await pushAll({ title, body, tag: 'activity-reminder' });
      sent.push({ kind: 'reminder', title, body });
    }
  }

  if (!stored || stored.reminderOn !== state.reminderOn || stored.goalWeek !== state.goalWeek) await writeState(state);
  return sent;
}

let timer: NodeJS.Timeout | null = null;

/** Check every minute; errors are logged and the next minute tries again. */
export function startActivityPush(log: (msg: string) => void): void {
  if (timer) return;
  timer = setInterval(() => {
    activityPushTick().catch((err: Error) => log(`Activity notifications: ${err.message}`));
  }, 60_000);
  timer.unref();
}

export function stopActivityPush(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
