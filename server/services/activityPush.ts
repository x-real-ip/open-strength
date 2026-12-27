// Push notifications about movement: an evening reminder when today's goal is not reached yet, and one notification a
// day when it is. They go to every device that turned notifications on (push.ts).
//
// A timer calls activityPushTick every minute (index.ts). What was already sent is kept in the settings table, so
// a restart never sends the same notification twice. One replica, like the rest timer.
import { localTime, minutesForPoints } from '../../shared/activityPoints.ts';
import { getSetting, one, run } from '../db.ts';
import { langOf } from '../i18n.ts';
import { getActivitySettings, recentShortcuts, todayGoal } from './activity.ts';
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
  /** Date the goal notification went out for. Missing in state from when the goal was weekly. */
  goalOn?: string | null;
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

/** Check today and send what is due. Returns what was sent (for tests and logs). */
export async function activityPushTick(now: Date = new Date()): Promise<SentPush[]> {
  const settings = await getActivitySettings();
  if (!settings.reminder && !settings.goalPush) return [];
  const lang = langOf(await getProfile());
  const fmt = (n: number) => n.toLocaleString(lang === 'nl' ? 'nl-NL' : 'en-GB');
  const { today: day, streak } = await todayGoal(now);
  const today = day.date;
  // A day whose goal is 0 (covered by earlier days) has nothing to reach, so nothing to announce either.
  const reached = day.total >= day.goal;
  const stored = await readState();
  // First run: a goal already reached today is not news, so it is not pushed.
  const state = { reminderOn: stored?.reminderOn ?? null, goalOn: stored?.goalOn !== undefined ? stored.goalOn : reached ? today : null };
  const sent: SentPush[] = [];
  // What is about to go out is written down first: a push service that is slow or fails never means the same one twice.
  const save = () => writeState(state);

  if (settings.goalPush && reached && day.goal > 0 && state.goalOn !== today) {
    state.goalOn = today;
    const title = lang === 'nl' ? 'Dagdoel gehaald' : "Today's goal reached";
    const body =
      lang === 'nl'
        ? `${fmt(day.total)} van ${fmt(day.goal)} punten vandaag.${streak > 1 ? ` Al ${streak} dagen op rij.` : ''}`
        : `${fmt(day.total)} of ${fmt(day.goal)} points today.${streak > 1 ? ` That's ${streak} days in a row.` : ''}`;
    await save();
    await pushAll({ title, body, tag: 'activity-goal' });
    sent.push({ kind: 'goal', title, body });
  }

  const sinceReminder = minutesOf(localTime(now)) - minutesOf(settings.reminderTime);
  if (settings.reminder && state.reminderOn !== today && sinceReminder >= 0) {
    state.reminderOn = today;
    if (sinceReminder <= REMINDER_WINDOW_MIN && !reached) {
      const left = day.goal - day.total;
      const { name, met } = await suggestion();
      const minutes = minutesForPoints(met, left);
      const title = lang === 'nl' ? 'Tijd om te bewegen' : 'Time to move';
      const body =
        lang === 'nl'
          ? `Nog ${fmt(left)} punten voor je dagdoel van ${fmt(day.goal)}, bijvoorbeeld ${minutes} min ${name}. Wat je tekortkomt, komt er morgen bij.`
          : `${fmt(left)} points to go for today's goal of ${fmt(day.goal)}, for example ${minutes} min ${name}. What you fall short is added to tomorrow.`;
      await save();
      await pushAll({ title, body, tag: 'activity-reminder' });
      sent.push({ kind: 'reminder', title, body });
    }
  }

  if (!stored || stored.reminderOn !== state.reminderOn || stored.goalOn !== state.goalOn) await save();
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
