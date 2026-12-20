// The week's activity points: a ring for points against the goal, and a stacked bar per day split by group.
import { useState } from 'react';
import type { ActivityDay, ActivityHistoryWeek } from '@shared/types.ts';
import { POINTS_GROUPS } from '@shared/activityPoints.ts';
import { dayLabel, GROUP_COLOR, groupName, points } from '../activity.ts';
import { locale, t } from '../i18n.ts';
import { BarChart } from './Charts.tsx';

/** Points this week against the weekly goal. The ring fills to the goal; past it, it stays full. */
export function WeekRing({ total, goal, size = 132 }: { total: number; goal: number; size?: number }) {
  const stroke = 12;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const share = goal > 0 ? Math.min(1, total / goal) : 0;
  return (
    <div className="week-ring" style={{ width: size, height: size }}>
      <svg
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={t(`${points(total)} of ${points(goal)} points this week`, `${points(total)} van ${points(goal)} punten deze week`)}
      >
        <circle cx={size / 2} cy={size / 2} r={r} className="track" strokeWidth={stroke} fill="none" />
        {share > 0 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            className={share >= 1 ? 'fill done' : 'fill'}
            strokeWidth={stroke}
            fill="none"
            strokeLinecap="round"
            strokeDasharray={`${c * share} ${c}`}
            transform={`rotate(-90 ${size / 2} ${size / 2})`}
          />
        )}
      </svg>
      <div className="week-ring-label" aria-hidden="true">
        <div className="value num">{points(total)}</div>
        <div className="faint small">/ {points(goal)}</div>
      </div>
    </div>
  );
}

const W = 320;

/** One stacked column per day, Monday first; the dashed line is the daily pace towards the weekly goal. */
export function DayBars({ days, goal, today }: { days: ActivityDay[]; goal: number; today: string }) {
  const [active, setActive] = useState<number | null>(null);
  const height = 150;
  const left = 34;
  const top = 6;
  const bottom = 20;
  const plotW = W - left;
  const plotH = height - top - bottom;
  const pace = goal / 7;
  const raw = Math.max(pace, ...days.map((d) => d.total), 1);
  const pow = 10 ** Math.floor(Math.log10(raw));
  const max = Math.ceil(raw / (pow / 2)) * (pow / 2);
  const slot = plotW / days.length;
  const barW = Math.min(28, slot - 8);
  const gap = 2;
  const todayIndex = days.findIndex((d) => d.date === today);
  const shown = active ?? (todayIndex >= 0 ? todayIndex : days.length - 1);
  const cur = days[shown];
  const usedGroups = POINTS_GROUPS.filter((g) => days.some((d) => d.byGroup[g] > 0));

  return (
    <figure className="chart" style={{ margin: 0 }}>
      <h3>{t('Points per day', 'Punten per dag')}</h3>
      <div className="sub">{t(`Dashed line: daily pace for the goal (${points(Math.round(pace))})`, `Stippellijn: dagtempo voor het doel (${points(Math.round(pace))})`)}</div>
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
              <text className={`axis${d.date === today ? ' today' : ''}`} x={x + barW / 2} y={height - 4} textAnchor="middle">
                {dayLabel(d.date, { weekday: 'narrow' })}
              </text>
              <rect x={left + i * slot} y={0} width={slot} height={height} fill="transparent" onMouseEnter={() => setActive(i)} onClick={() => setActive(i)} />
            </g>
          );
        })}
        <line className="target" x1={left} x2={W} y1={top + plotH - (pace / max) * plotH} y2={top + plotH - (pace / max) * plotH} />
      </svg>
      <div className="readout" aria-live="polite">
        {cur && (
          <>
            {dayLabel(cur.date, { weekday: 'long', day: 'numeric', month: 'short' })}: <b>{t(`${points(cur.total)} points`, `${points(cur.total)} punten`)}</b>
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
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}

/** Activity points per week over the last 12 weeks, with the weekly goal as a dashed line. */
export function ActivityHistoryChart({ weeks }: { weeks: ActivityHistoryWeek[] }) {
  if (!weeks.length) return null;
  const goal = weeks[weeks.length - 1].goal;
  const reached = weeks.filter((w) => w.points >= w.goal).length;
  return (
    <section className="section stack">
      <BarChart
        title={t('Activity points per week', 'Bewegingspunten per week')}
        sub={t(`Last 12 weeks; dashed line: goal ${points(goal)} (reached ${reached}×)`, `Laatste 12 weken; stippellijn: doel ${points(goal)} (${reached}× gehaald)`)}
        target={goal}
        data={weeks.map((w) => ({
          label: new Date(`${w.start}T12:00:00Z`).toLocaleDateString(locale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }),
          value: w.points,
          detail: t(`${points(w.points)} of ${points(w.goal)} points`, `${points(w.points)} van ${points(w.goal)} punten`),
        }))}
      />
    </section>
  );
}

/** Weeks in a row with the goal reached; the week in progress adds one once its goal is reached. */
export function Streak({ before: sent, total, goal }: { before: number | undefined; total: number; goal: number }) {
  // A summary cached on the device before streaks existed has none.
  const before = sent ?? 0;
  const reached = total >= goal;
  const n = before + (reached ? 1 : 0);
  if (n === 0) return null;
  const weeks = (k: number) => (k === 1 ? t('1 week', '1 week') : t(`${k} weeks`, `${k} weken`));
  return (
    <div className="streak small">
      <span className={`streak-dot${reached ? ' done' : ''}`} aria-hidden="true" />
      {reached
        ? t(`Streak: ${weeks(n)} in a row`, `Reeks: ${weeks(n)} op rij`)
        : t(`Streak: ${weeks(before)}. Reach the goal to make it ${before + 1}.`, `Reeks: ${weeks(before)}. Haal je doel voor ${before + 1}.`)}
    </div>
  );
}
