// Today is for logging: today's goal in one line (the days and the breakdown are on Week), one-tap logging for today, what
// is logged today so far, and the next gym workout as one of the ways to earn points.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import type { ActivityShortcut, ActivityType, TodayResponse } from '@shared/types.ts';
import { calculateActivityPoints, localDate, pointsGroupOf, weekGoals } from '@shared/activityPoints.ts';
import { api, logActivity } from '../api.ts';
import { useInfo } from '../App.tsx';
import { carryLabel, dayLabel, dayStatus, GROUP_COLOR, points, stepsLabel, withPending, type ShownEntry } from '../activity.ts';
import { Streak } from '../components/ActivityCharts.tsx';
import { ActivitySheet, type GymStart } from '../components/ActivitySheet.tsx';
import { NutritionToday } from '../components/NutritionToday.tsx';
import { StepsForm } from '../components/StepsForm.tsx';
import { ErrorState, Fab, Loading, Sheet, toast, useLoad } from '../components/ui.tsx';
import { versionLabel } from '../format.ts';
import { useGymStart } from '../gym.ts';
import { t } from '../i18n.ts';

export default function TodayPage() {
  const info = useInfo();
  const today = localDate();
  const { data, error, loading, reload } = useLoad(() => Promise.all([api.activitySummary(), api.activityTypes()]));
  // Loaded after the page, never blocking it: the gym workout and the one-tap shortcuts.
  const gymState = useLoad(() => api.today().catch(() => null));
  const shortcuts = useLoad(() => api.activityShortcuts().catch(() => null));
  const gym = useGymStart(gymState.data);
  const [sheet, setSheet] = useState<{ entry: ShownEntry | null } | null>(null);
  const [stepsOpen, setStepsOpen] = useState(false);

  // Re-render when the queue changes; reload once it has been sent.
  const [, setTick] = useState(0);
  useEffect(() => {
    const onQueue = () => setTick((n) => n + 1);
    const onSynced = () => {
      void reload();
      void shortcuts.reload();
    };
    window.addEventListener('open-strength:activity-queue', onQueue);
    window.addEventListener('open-strength:activity-synced', onSynced);
    // Steps from Home Assistant, when linked: fresh totals when Today opens (the server limits how often).
    api
      .syncSteps()
      .then((r) => {
        if (r.updated > 0) void reload();
      })
      .catch(() => {});
    return () => {
      window.removeEventListener('open-strength:activity-queue', onQueue);
      window.removeEventListener('open-strength:activity-synced', onSynced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState message={error ?? t('Loading failed', 'Laden is mislukt')} onRetry={reload} />;
  const [{ summary: server }, { types }] = data;
  const summary = withPending(server, types);
  const todayTotal = summary.days.find((d) => d.date === today)?.total ?? 0;
  // Missing only when offline with a summary from before today's week (or from before the daily goal).
  const { days: goals, streak } = weekGoals(summary, today);
  const goal = goals.find((g) => g.date === today);
  const carry = goal && carryLabel(goal);
  const todayEntries = (summary.entries as ShownEntry[]).filter((e) => e.performedOn === today);
  const todaySteps = summary.steps.find((s) => s.date === today);
  const typeById = new Map(types.map((ty) => [ty.id, ty]));

  return (
    <main className="page with-fab">
      <div className="page-head">
        <div className="brand">
          OPEN STRENGTH <span className="version">{versionLabel(info.version)}</span>
        </div>
        <span className="faint small">{dayLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}</span>
      </div>

      {/* Today's goal in one line; the days and the breakdown live on Week, so Today stays about logging. */}
      <Link
        to="/activity"
        className="panel goal-strip"
        aria-label={goal ? t(`${points(todayTotal)} of ${points(goal.goal)} points today`, `${points(todayTotal)} van ${points(goal.goal)} punten vandaag`) : t(`${points(todayTotal)} points today`, `${points(todayTotal)} punten vandaag`)}
      >
        <div className="spread">
          <span className="small">
            <span className="faint">{t('Today', 'Vandaag')}</span> <b className="num today-points">{points(todayTotal)}</b>
            {goal && <span className="faint today-goal"> / {points(goal.goal)}</span>} <span className="faint">{t('points', 'punten')}</span>
          </span>
          <span className="link-btn small">{t('Week ›', 'Week ›')}</span>
        </div>
        {goal && (
          <>
            <div className="goal-strip-bar" aria-hidden="true">
              <i className={goal.reached ? 'done' : ''} style={{ width: `${goal.reached ? 100 : (goal.total / goal.goal) * 100}%` }} />
            </div>
            <div className="small today-status">{dayStatus(goal)}</div>
            {carry && <div className="faint small today-carry">{carry}</div>}
            <Streak days={streak} reachedToday={goal.reached} />
          </>
        )}
        {summary.pendingCount > 0 && (
          <span className="sync-badge small">{t(`${summary.pendingCount} not synced`, `${summary.pendingCount} niet gesynchroniseerd`)}</span>
        )}
      </Link>

      <section className="section">
        <h2>{t('Log for today', 'Loggen voor vandaag')}</h2>
        <p className="faint small" style={{ margin: '4px 0 12px' }}>
          {t('One tap adds it to today. Earlier day? Use + and pick the date.', 'Eén tik zet het op vandaag. Andere dag? Gebruik + en kies de datum.')}
        </p>
        <QuickLog shortcuts={shortcuts.data?.shortcuts ?? []} typeById={typeById} today={today} onSteps={() => setStepsOpen(true)} onOther={() => setSheet({ entry: null })} />
      </section>

      <section className="section">
        <h2 style={{ marginBottom: 12 }}>{t('Logged today', 'Gelogd vandaag')}</h2>
        {todayEntries.length === 0 && !todaySteps ? (
          <p className="faint small">{t('Nothing logged today yet.', 'Vandaag nog niets gelogd.')}</p>
        ) : (
          <div className="list">
            {todaySteps && (
              <button className="list-row" onClick={() => setStepsOpen(true)}>
                <i className="swatch" style={{ background: GROUP_COLOR.steps }} />
                <div className="grow">
                  <div className="title">{t('Steps', 'Stappen')}</div>
                  <div className="sub">{stepsLabel(todaySteps)}</div>
                </div>
                <span className="num act-points">{points(todaySteps.points)}</span>
              </button>
            )}
            {todayEntries.map((e) => (
              <button key={e.clientId ?? e.id} className="list-row" onClick={() => setSheet({ entry: e })}>
                <i className="swatch" style={{ background: GROUP_COLOR[pointsGroupOf(e.category)] }} />
                <div className="grow">
                  <div className="title">
                    {e.name}
                    {e.source === 'workout' && <span className="pill program act-pill">{t('Gym', 'Gym')}</span>}
                  </div>
                  <div className="sub">
                    {e.durationMin} min
                    {e.pending && <span className="sync-badge"> · {t('not synced', 'niet gesynchroniseerd')}</span>}
                  </div>
                </div>
                <span className="num act-points">{points(e.points)}</span>
              </button>
            ))}
          </div>
        )}
      </section>

      <GymCard state={gymState.data} gym={gym} />
      <NutritionToday />

      <ActivitySheet
        open={!!sheet}
        onClose={() => setSheet(null)}
        types={types}
        bodyWeightKg={summary.bodyWeightKg}
        entry={sheet?.entry ?? null}
        onSaved={() => setSheet(null)}
        gym={gym}
      />
      <Sheet open={stepsOpen} onClose={() => setStepsOpen(false)} label={t('Steps', 'Stappen')}>
        <StepsForm summary={summary} today={today} onSaved={() => setStepsOpen(false)} />
      </Sheet>
      <Fab label={t('Log activity', 'Activiteit loggen')} onClick={() => setSheet({ entry: null })} />
    </main>
  );
}

/** One tap logs what you logged before, for today; Steps (and Other, when there is room) open a sheet. */
function QuickLog({
  shortcuts,
  typeById,
  today,
  onSteps,
  onOther,
}: {
  shortcuts: ActivityShortcut[];
  typeById: Map<number, ActivityType>;
  today: string;
  onSteps: () => void;
  onOther: () => void;
}) {
  const shown = shortcuts.flatMap((s) => {
    const type = typeById.get(s.activityTypeId);
    return type ? [{ ...s, type, points: calculateActivityPoints(type.met, s.durationMin) }] : [];
  });
  const log = async (s: (typeof shown)[number]) => {
    await logActivity({ activityTypeId: s.activityTypeId, performedOn: today, durationMin: s.durationMin, note: '' });
    toast(t(`Logged: ${s.type.name}, ${points(s.points)} points`, `Gelogd: ${s.type.name}, ${points(s.points)} punten`));
  };
  return (
    <div className="quick-log">
      {shown.map((s) => (
        <button key={`${s.activityTypeId}-${s.durationMin}`} className="shortcut" onClick={() => void log(s)}>
          <span className="title">
            <span className="shortcut-plus" aria-hidden="true">+</span> {s.type.name}
          </span>
          <span className="sub">
            {s.durationMin} min · +{points(s.points)}
          </span>
        </button>
      ))}
      <button className="shortcut" onClick={onSteps}>
        <span className="title">
          <span className="shortcut-plus" aria-hidden="true">+</span> {t('Steps', 'Stappen')}
        </span>
        <span className="sub">{t('day total', 'dagtotaal')}</span>
      </button>
      {/* The + button does the same; this tile only fills an empty spot in the grid. */}
      {shown.length % 2 === 0 && (
        <button className="shortcut" onClick={onOther}>
          <span className="title">
            <span className="shortcut-plus" aria-hidden="true">+</span> {t('Other activity', 'Andere activiteit')}
          </span>
          <span className="sub">{t('pick from the list', 'kies uit de lijst')}</span>
        </button>
      )}
    </div>
  );
}

/** The gym as one way to earn points: start the next workout, carry on, or set it up. */
function GymCard({ state, gym }: { state: TodayResponse | null; gym: GymStart | null }) {
  if (!state) return null;
  let body;
  if (!state.hasProfile) {
    body = (
      <>
        <p className="muted small" style={{ margin: 0 }}>
          {t(
            'Want a strength program that progresses by itself? Set up your profile; finished workouts count as points.',
            'Wil je een krachtprogramma dat vanzelf zwaarder wordt? Stel je profiel in; afgeronde trainingen tellen als punten.',
          )}
        </p>
        <Link className="btn block" to="/profile">
          {t('Set up your profile', 'Profiel instellen')}
        </Link>
      </>
    );
  } else if (state.inProgressWorkoutId) {
    body = (
      <Link className="btn primary block" to={`/workout/${state.inProgressWorkoutId}`}>
        {t('Continue workout', 'Verder met training')}
      </Link>
    );
  } else if (state.program && state.nextDay && !state.program.isComplete && gym) {
    const { program, nextDay } = state;
    body = (
      <>
        <div>
          <div className="spread">
            <span className="muted small">
              {t(`Workout ${program.workoutNumber} of ${program.totalWorkouts}`, `Training ${program.workoutNumber} van ${program.totalWorkouts}`)}
            </span>
            {state.isDeload && <span className="tag deload">Deload</span>}
          </div>
          <div className="gym-day">{nextDay.name}</div>
          <div className="faint small">
            {t(`${nextDay.exercises.length} exercises`, `${nextDay.exercises.length} oefeningen`)}
            {nextDay.focus ? ` · ${nextDay.focus}` : ''}
          </div>
        </div>
        <button className="btn primary block" onClick={gym.onStart}>
          {t('Start workout', 'Start training')}
        </button>
      </>
    );
  } else {
    body = (
      <Link className="btn block" to="/fitness">
        {state.program?.isComplete ? t('Make the next block', 'Maak het volgende blok') : t('Make my program', 'Maak mijn programma')}
      </Link>
    );
  }
  return (
    <section className="section">
      <div className="spread" style={{ marginBottom: 12 }}>
        <h2>{t('Strength', 'Kracht')}</h2>
        <Link to="/fitness" className="link-btn small">
          {t('Fitness ›', 'Fitness ›')}
        </Link>
      </div>
      <div className="panel stack">{body}</div>
    </section>
  );
}
