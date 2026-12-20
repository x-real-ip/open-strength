import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { POINTS_GROUPS, addDays, getWeekRange, localDate, calculateStepPoints } from '@shared/activityPoints.ts';
import { api, setSteps } from '../api.ts';
import { dayLabel, GROUP_COLOR, groupName, points, withPending, type ShownEntry } from '../activity.ts';
import { DayBars, WeekRing } from '../components/ActivityCharts.tsx';
import { ActivitySheet } from '../components/ActivitySheet.tsx';
import { ErrorState, Loading, toast, useLoad } from '../components/ui.tsx';
import { t } from '../i18n.ts';

/** Week overview of activity points: progress to the goal, points per day, steps, and the week's entries. */
export default function ActivityPage() {
  const [params, setParams] = useSearchParams();
  const today = localDate();
  const current = getWeekRange(today);
  const week = params.get('week') ?? current.week;
  const { data, error, loading, reload } = useLoad(() => Promise.all([api.activitySummary(week === current.week ? undefined : week), api.activityTypes()]), [week]);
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
  const left = Math.max(0, summary.goal - summary.total);
  const goWeek = (offset: number) => {
    const next = getWeekRange(addDays(summary.start, offset * 7)).week;
    setParams(next === current.week ? {} : { week: next }, { replace: true });
  };

  return (
    <main className="page">
      <div className="page-head">
        <h1>{t('Activity', 'Beweging')}</h1>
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
        <WeekRing total={summary.total} goal={summary.goal} />
        <div className="stack" style={{ gap: 8 }}>
          <div>
            <div className="act-left">{left > 0 ? t(`${points(left)} to go`, `Nog ${points(left)}`) : t('Goal reached', 'Doel gehaald')}</div>
            <div className="faint small">{t(`Weekly goal ${points(summary.goal)} points`, `Weekdoel ${points(summary.goal)} punten`)}</div>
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
          {summary.pendingCount > 0 && (
            <span className="sync-badge">{t(`${summary.pendingCount} not synced`, `${summary.pendingCount} niet gesynchroniseerd`)}</span>
          )}
        </div>
      </section>

      <button className="btn primary big block" style={{ marginTop: 16 }} onClick={() => setSheet({ entry: null })}>
        {t('Log activity', 'Activiteit loggen')}
      </button>

      <StepsForm summary={summary} today={today} key={summary.week} />

      <section className="section">
        <DayBars days={summary.days} goal={summary.goal} today={today} />
      </section>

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
                      {dayLabel(row.date, { weekday: 'short', day: 'numeric' })} · {points(row.steps)} {t('steps', 'stappen')}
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
      />
    </main>
  );
}

type Row = { kind: 'entry'; date: string; entry: ShownEntry } | { kind: 'steps'; date: string; steps: number; points: number };

function mergedRows(entries: ShownEntry[], steps: { date: string; steps: number; points: number }[]): Row[] {
  const rows: Row[] = [...entries.map((entry) => ({ kind: 'entry' as const, date: entry.performedOn, entry })), ...steps.map((s) => ({ kind: 'steps' as const, ...s }))];
  return rows.sort((a, b) => b.date.localeCompare(a.date));
}

/** The step total of one day of the week; a new value replaces the old one. */
function StepsForm({ summary, today }: { summary: ReturnType<typeof withPending>; today: string }) {
  const days = useMemo(() => summary.days.map((d) => d.date).filter((d) => d <= today), [summary.days, today]);
  const [date, setDate] = useState(days.includes(today) ? today : days[days.length - 1]);
  const stored = summary.steps.find((s) => s.date === date)?.steps;
  const [value, setValue] = useState('');
  const steps = parseInt(value, 10);
  const valid = Number.isInteger(steps) && steps >= 0 && steps <= 200_000;
  if (!date) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await setSteps(date, steps);
    setValue('');
    toast(t(`Steps saved: ${points(calculateStepPoints(steps))} points`, `Stappen opgeslagen: ${points(calculateStepPoints(steps))} punten`));
  };

  return (
    <section className="section stack">
      <div className="spread">
        <h2>{t('Steps', 'Stappen')}</h2>
        <select className="select compact" aria-label={t('Day', 'Dag')} value={date} onChange={(e) => setDate(e.target.value)}>
          {days.map((d) => (
            <option key={d} value={d}>
              {d === today ? t('Today', 'Vandaag') : dayLabel(d, { weekday: 'long', day: 'numeric' })}
            </option>
          ))}
        </select>
      </div>
      <form className="row" style={{ gap: 8 }} onSubmit={submit}>
        <input
          className="input num"
          type="number"
          inputMode="numeric"
          min={0}
          max={200000}
          step={1}
          placeholder={stored !== undefined ? points(stored) : t('Steps that day', 'Stappen die dag')}
          aria-label={t('Step total for the day', 'Stappentotaal van de dag')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ flex: 1 }}
        />
        <button className="btn primary" disabled={!valid}>
          {t('Save steps', 'Stappen opslaan')}
        </button>
      </form>
      <p className="faint small" style={{ margin: 0 }}>
        {valid ? `${points(calculateStepPoints(steps))} ${t('points', 'punten')}. ` : ''}
        {t("Don't log walking minutes for steps already counted here.", 'Log geen wandelminuten voor stappen die hier al meetellen.')}
      </p>
    </section>
  );
}
