// Activity points: a stacked bar per day split by group with that day's goal, the weeks before, and the streak.
import { useState } from 'react';
import type { ActivityDay, ActivityHistoryWeek } from '@shared/types.ts';
import { POINTS_GROUPS, type DayGoal } from '@shared/activityPoints.ts';
import { dayLabel, GROUP_COLOR, groupName, points } from '../activity.ts';
import { locale, t } from '../i18n.ts';
import { BarChart } from './Charts.tsx';

const W = 320;

/** One stacked column per day, Monday first; the dashed mark is that day's goal, with what earlier days carried over. */
export function DayBars({ days, goals, today }: { days: ActivityDay[]; goals: DayGoal[]; today: string }) {
  const [active, setActive] = useState<number | null>(null);
  const height = 150;
  const left = 34;
  const top = 6;
  const bottom = 20;
  const plotW = W - left;
  const plotH = height - top - bottom;
  const goalOf = new Map(goals.map((g) => [g.date, g]));
  const raw = Math.max(...goals.map((g) => g.goal), ...days.map((d) => d.total), 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const max = Math.ceil(raw / (pow / 2)) * (pow / 2);
  const slot = plotW / days.length;
  const barW = Math.min(28, slot - 8);
  const gap = 2;
  const todayIndex = days.findIndex((d) => d.date === today);
  const shown = active ?? (todayIndex >= 0 ? todayIndex : days.length - 1);
  const cur = days[shown];
  const curGoal = goalOf.get(cur?.date);
  const usedGroups = POINTS_GROUPS.filter((g) => days.some((d) => d.byGroup[g] > 0));

  return (
    <figure className="chart" style={{ margin: 0 }}>
      <h3>{t('Points per day', 'Punten per dag')}</h3>
      {goals.length > 0 && <div className="sub">{t("Dashed line: that day's goal, with what earlier days carried over", 'Stippellijn: het doel van die dag, met wat er van eerdere dagen bij of af ging')}</div>}
      {usedGroups.length > 1 && (
        <div className="legend">
          {usedGroups.map((g) => (
            <span key={g}>
              <i style={{ background: GROUP_COLOR[g] }} />
              {groupName(g)}
            </span>
          ))}
        </div>
      )}
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-label={t('Points per day this week', 'Punten per dag deze week')} onMouseLeave={() => setActive(null)}>
        <g className="grid">
          {[0, 0.5, 1].map((f) => (
            <line key={f} x1={left} x2={W} y1={top + plotH * (1 - f)} y2={top + plotH * (1 - f)} />
          ))}
        </g>
        {[0, 0.5, 1].map((f) => (
          <text key={f} className="axis" x={left - 6} y={top + plotH * (1 - f) + 4} textAnchor="end">
            {points(Math.round(max * f))}
          </text>
        ))}
        {days.map((d, i) => {
          const x = left + i * slot + (slot - barW) / 2;
          let base = top + plotH;
          const segments = POINTS_GROUPS.filter((g) => d.byGroup[g] > 0);
          return (
            <g key={d.date} opacity={shown === i ? 1 : 0.6}>
              {segments.map((g, si) => {
                const h = (d.byGroup[g] / max) * plotH;
                const bottomY = base - (si > 0 ? gap : 0);
                const topY = base - h;
                base = topY;
                const hh = bottomY - topY;
                if (hh <= 0) return null;
                const isTop = si === segments.length - 1;
                const r = isTop ? Math.min(4, hh) : 0;
                return (
                  <path
                    key={g}
                    d={`M${x},${bottomY} V${topY + r} Q${x},${topY} ${x + r},${topY} H${x + barW - r} Q${x + barW},${topY} ${x + barW},${topY + r} V${bottomY} Z`}
                    fill={GROUP_COLOR[g]}
                  />
                );
              })}
              {goalOf.has(d.date) && (
                <line className="target" x1={left + i * slot + 2} x2={left + (i + 1) * slot - 2} y1={top + plotH - (goalOf.get(d.date)!.goal / max) * plotH} y2={top + plotH - (goalOf.get(d.date)!.goal / max) * plotH} />
              )}
              <text className={`axis${d.date === today ? ' today' : ''}`} x={x + barW / 2} y={height - 4} textAnchor="middle">
                {dayLabel(d.date, { weekday: 'narrow' })}
              </text>
              <rect x={left + i * slot} y={0} width={slot} height={height} fill="transparent" onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} />
            </g>
          );
        })}
      </svg>
      <div className="readout" aria-live="polite">
        {cur && (
          <>
            {dayLabel(cur.date, { weekday: 'long', day: 'numeric', month: 'short' })}: <b>{t(`${points(cur.total)} points`, `${points(cur.total)} punten`)}</b>
            {curGoal && t(` of ${points(curGoal.goal)}`, ` van ${points(curGoal.goal)}`)}
            {POINTS_GROUPS.filter((g) => cur.byGroup[g] > 0).length > 1 &&
              ` (${POINTS_GROUPS.filter((g) => cur.byGroup[g] > 0)
                .map((g) => `${groupName(g).toLowerCase()} ${points(cur.byGroup[g])}`)
                .join(', ')})`}
          </>
        )}
      </div>
      <details className="why">
        <summary>{t('Show as table', 'Toon als tabel')}</summary>
        <table className="small data-table">
          <thead>
            <tr>
              <th />
              {POINTS_GROUPS.map((g) => (
                <th key={g}>{groupName(g)}</th>
              ))}
              <th>{t('Total', 'Totaal')}</th>
              {goals.length > 0 && <th>{t('Goal', 'Doel')}</th>}
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date}>
                <td>{dayLabel(d.date, { weekday: 'short', day: 'numeric' })}</td>
                {POINTS_GROUPS.map((g) => (
                  <td key={g}>{points(d.byGroup[g])}</td>
                ))}
                <td>{points(d.total)}</td>
                {goals.length > 0 && <td>{goalOf.has(d.date) ? points(goalOf.get(d.date)!.goal) : '–'}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Activity points per week over the last 12 weeks. */
export function ActivityHistoryChart({ weeks }: { weeks: ActivityHistoryWeek[] }) {
  if (!weeks.length) return null;
  return (
    <section className="section stack">
      <BarChart
        title={t('Activity points per week', 'Bewegingspunten per week')}
        sub={t('Last 12 weeks', 'Laatste 12 weken')}
        data={weeks.map((w) => ({
          label: new Date(`${w.start}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
          value: w.points,
          detail: t(`${points(w.points)} points`, `${points(w.points)} punten`),
        }))}
      />
    </section>
  );
}

/** Days in a row with the goal reached; today adds one once its goal is reached. */
export function Streak({ days, reachedToday }: { days: number; reachedToday: boolean }) {
  if (days === 0) return null;
  const n = days === 1 ? t('1 day', '1 dag') : t(`${days} days`, `${days} dagen`);
  return (
    <div className="streak small">
      <span className={`streak-dot${reachedToday ? ' done' : ''}`} aria-hidden="true" />
      {reachedToday ? t(`Streak: ${n} in a row`, `Reeks: ${n} op rij`) : t(`Streak: ${n}. Reach today's goal to make it ${days + 1}.`, `Reeks: ${n}. Haal je dagdoel voor ${days + 1}.`)}
    </div>
  );
}
