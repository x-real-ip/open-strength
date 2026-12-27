import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { DailySteps } from '@shared/types.ts';
import { POINTS_GROUPS, addDays, getWeekRange, localDate, weekGoals } from '@shared/activityPoints.ts';
import { api } from '../api.ts';
import { carryLabel, dayLabel, dayStatus, GROUP_COLOR, groupName, points, stepsLabel, withPending, type ShownEntry } from '../activity.ts';
import { ActivityHistoryChart, DayBars, Streak } from '../components/ActivityCharts.tsx';
import { ActivitySheet } from '../components/ActivitySheet.tsx';
import { StepsForm } from '../components/StepsForm.tsx';
import { ErrorState, Fab, Loading, useLoad } from '../components/ui.tsx';
import { useGymStart } from '../gym.ts';
import { t } from '../i18n.ts';

/** Week overview of activity points: points and goal per day, steps, the week's entries and earlier weeks. */
export default function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const today = localDate();
  const current = getWeekRange(today);
  const week = params.get('week') ?? current.week;
  const { data, error, loading, reload } = useLoad(() => Promise.all([api.activitySummary(week === current.week ? undefined : week), api.activityTypes()]), [week]);
  // Loaded after the page: the weeks before, and the next gym workout for the log sheet.
  const history = useLoad(() => api.activityHistory(12).catch(() => null));
  const gymState = useLoad(() => api.today().catch(() => null));
  const gym = useGymStart(gymState.data);
  // Re-render when the queue changes; reload once it has been sent.
  const [, setTick] = useState(0);
  useEffect(() => {
    const onQueue = () => setTick((n) => n + 1);
    const onSynced = () => void reload();
    window.addEventListener('open-strength:activity-queue', onQueue);
    window.addEventListener('open-strength:activity-synced', onSynced);
    return () => {
      window.removeEventListener('open-strength:activity-queue', onQueue);
      window.removeEventListener('open-strength:activity-synced', onSynced);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [week]);

  const [sheet, setSheet] = useState<{ entry: ShownEntry | null } | null>(params.get('log') ? { entry: null } : null);

  if (loading && !data) return <Loading />;
  if (error || !data) return <ErrorState message={error ?? t('Loading failed', 'Laden is mislukt')} onRetry={reload} />;
  const [{ summary: server }, { types }] = data;
  const summary = withPending(server, types);
  const isCurrent = summary.week === current.week;
  const { days: goals, streak } = weekGoals(summary, today);
  const todayGoal = goals.find((g) => g.date === today);
  const carry = todayGoal && carryLabel(todayGoal);
  const reached = goals.filter((g) => g.reached).length;
  const goWeek = (offset: number) => {
    const next = getWeekRange(addDays(summary.start, offset * 7)).week;
    setParams(next === current.week ? {} : { week: next }, { replace: true });
  };

  return (
    <main className="page with-fab">
      <div className="page-head">
        <h1>{t('Week', 'Week')}</h1>
        <div className="row week-nav">
          <button className="icon-btn" aria-label={t('Previous week', 'Vorige week')} onClick={() => goWeek(-1)}>
            ‹
          </button>
          <span className="small muted">
            {isCurrent ? t('This week', 'Deze week') : `${dayLabel(summary.start, { day: 'numeric', month: 'short' })} – ${dayLabel(summary.end, { day: 'numeric', month: 'short' })}`}
          </span>
          <button className="icon-btn" aria-label={t('Next week', 'Volgende week')} disabled={isCurrent} onClick={() => goWeek(1)}>
            ›
          </button>
        </div>
      </div>

      <section className="panel act-hero">
        <div>
          <div className="act-left">
            <span className="num week-total">{points(summary.total)}</span> {t('points', 'punten')}
          </div>
          {goals.length > 0 && (
            <div className="faint small">
              {t(`Daily goal reached on ${reached} of ${goals.length} ${goals.length === 1 ? 'day' : 'days'}`, `Dagdoel gehaald op ${reached} van ${goals.length} ${goals.length === 1 ? 'dag' : 'dagen'}`)}
            </div>
          )}
        </div>
        <div className="act-groups small">
          {POINTS_GROUPS.filter((g) => summary.byGroup[g] > 0).map((g) => (
            <div key={g} className="row" style={{ gap: 8 }}>
              <i className="swatch" style={{ background: GROUP_COLOR[g] }} />
              <span className="grow">{groupName(g)}</span>
              <span className="num">{points(summary.byGroup[g])}</span>
            </div>
          ))}
        </div>
        {todayGoal && (
          <div className="small">
            {t(`Today ${points(todayGoal.total)} of ${points(todayGoal.goal)}`, `Vandaag ${points(todayGoal.total)} van ${points(todayGoal.goal)}`)} · {dayStatus(todayGoal)}
            {carry && <div className="faint">{carry}</div>}
          </div>
        )}
        {todayGoal && <Streak days={streak} reachedToday={todayGoal.reached} />}
        {summary.pendingCount > 0 && (
          <span className="sync-badge small">{t(`${summary.pendingCount} not synced`, `${summary.pendingCount} niet gesynchroniseerd`)}</span>
        )}
      </section>

      <StepsForm summary={summary} today={today} key={summary.week} />

      <section className="section">
        <DayBars days={summary.days} goals={goals} today={today} />
      </section>

      {history.data && <ActivityHistoryChart weeks={history.data.weeks} />}

      <section className="section">
        <h2 style={{ marginBottom: 12 }}>{isCurrent ? t('This week', 'Deze week') : t('That week', 'Die week')}</h2>
        {summary.entries.length === 0 && summary.steps.length === 0 ? (
          <div className="panel faint small">
            {t('Nothing logged yet. Gym workouts show up here by themselves when you finish them.', 'Nog niets gelogd. Krachttrainingen verschijnen hier vanzelf als je ze afrondt.')}
          </div>
        ) : (
          <div className="list">
            {mergedRows(summary.entries, summary.steps).map((row) =>
              row.kind === 'entry' ? (
                <button key={`e${row.entry.id}`} className="list-row" onClick={() => setSheet({ entry: row.entry })}>
                  <div className="grow">
                    <div className="title">
                      {row.entry.name}
                      {row.entry.source === 'workout' && <span className="pill program act-pill">{t('Gym', 'Gym')}</span>}
                    </div>
                    <div className="sub">
                      {dayLabel(row.entry.performedOn, { weekday: 'short', day: 'numeric' })} · {row.entry.durationMin} min
                      {row.entry.kcal !== null && ` · ≈ ${points(row.entry.kcal)} kcal`}
                      {row.entry.pending && <span className="sync-badge"> · {t('not synced', 'niet gesynchroniseerd')}</span>}
                    </div>
                  </div>
                  <span className="num act-points">{points(row.entry.points)}</span>
                </button>
              ) : (
                <div key={`s${row.date}`} className="list-row">
                  <div className="grow">
                    <div className="title">{t('Steps', 'Stappen')}</div>
                    <div className="sub">
                      {dayLabel(row.date, { weekday: 'short', day: 'numeric' })} · {stepsLabel(row)}
                    </div>
                  </div>
                  <span className="num act-points">{points(row.points)}</span>
                </div>
              ),
            )}
          </div>
        )}
        {summary.bodyWeightKg !== null && (
          <p className="faint small">{t('kcal: estimate, gross, from your profile weight.', 'kcal: schatting, bruto, op basis van je profielgewicht.')}</p>
        )}
      </section>

      <p className="faint small section">
        {t('Points = MET × minutes / 3.5, so 1 point is about a minute of walking or 100 steps. ', 'Punten = MET × minuten / 3,5, dus 1 punt is ongeveer een minuut wandelen of 100 stappen. ')}
        {t('MET values: 2024 Adult Compendium of Physical Activities', 'MET-waarden: 2024 Adult Compendium of Physical Activities')} (
        <a href="https://pacompendium.com" target="_blank" rel="noreferrer">
          pacompendium.com
        </a>
        ). <Link to="/profile#activity">{t('Goal and own activities', 'Doel en eigen activiteiten')}</Link>
      </p>

      <ActivitySheet
        open={!!sheet}
        onClose={() => setSheet(null)}
        types={types}
        bodyWeightKg={summary.bodyWeightKg}
        entry={sheet?.entry ?? null}
        onSaved={() => setSheet(null)}
        gym={gym}
      />
      <Fab label={t('Log activity', 'Activiteit loggen')} onClick={() => setSheet({ entry: null })} />
    </main>
  );
}

type Row = { kind: 'entry'; date: string; entry: ShownEntry } | ({ kind: 'steps' } & DailySteps);

function mergedRows(entries: ShownEntry[], steps: DailySteps[]): Row[] {
  const rows: Row[] = [...entries.map((entry) => ({ kind: 'entry' as const, date: entry.performedOn, entry })), ...steps.map((s) => ({ kind: 'steps' as const, ...s }))];
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}
