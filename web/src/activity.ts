// Activity points on the device: labels, colours, and the server's week summary with the changes that are still
// in the offline queue laid over it. Points come from shared/activityPoints.ts, the same module the server uses.
import type { ActivityLog, ActivityType, ActivityWeekSummary, DailySteps } from '@shared/types.ts';
import {
  calculateActivityPoints,
  calculateStepPoints,
  estimateKcal,
  summarizeWeek,
  type ActivityCategory,
  type DayGoal,
  type PointsGroup,
} from '@shared/activityPoints.ts';
import { activityOpsAll } from './offlineStore.ts';
import { locale, t } from './i18n.ts';

export function categoryName(c: ActivityCategory): string {
  return {
    walking: t('Walking', 'Wandelen'),
    running: t('Running', 'Hardlopen'),
    cycling: t('Cycling', 'Fietsen'),
    strength: t('Strength', 'Kracht'),
    conditioning: t('Conditioning', 'Conditie'),
    mobility: t('Mobility', 'Mobiliteit'),
    other: t('Other', 'Overig'),
  }[c];
}

export function groupName(g: PointsGroup): string {
  return { steps: t('Steps', 'Stappen'), cardio: t('Cardio', 'Cardio'), strength: t('Strength', 'Kracht'), other: t('Other', 'Overig') }[g];
}

/** Fixed colour per group, in stack order; checked for colour-blind separation on the panel colour. */
export const GROUP_COLOR: Record<PointsGroup, string> = {
  steps: 'var(--act-steps)',
  cardio: 'var(--act-cardio)',
  strength: 'var(--act-strength)',
  other: 'var(--act-other)',
};

export const points = (n: number) => n.toLocaleString(locale());

/** "4,100 steps", with "· Home Assistant" when the total was read from there. */
export function stepsLabel(s: DailySteps): string {
  return `${points(s.steps)} ${t('steps', 'stappen')}${s.source === 'home_assistant' ? ' · Home Assistant' : ''}`;
}

/** "Mon 14" style label for a YYYY-MM-DD date. */
export function dayLabel(date: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short' }): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString(locale(), { timeZone: 'UTC', ...opts });
}

/** Where today's goal comes from: "Daily goal 100 + 30 short from earlier days". Null when nothing was carried over. */
export function carryLabel(g: DayGoal): string | null {
  if (g.carried === 0) return null;
  return g.carried > 0
    ? t(`Daily goal ${points(g.base)} + ${points(g.carried)} short from earlier days`, `Dagdoel ${points(g.base)} + ${points(g.carried)} tekort van eerdere dagen`)
    : t(`Daily goal ${points(g.base)} − ${points(-g.carried)} extra from earlier days`, `Dagdoel ${points(g.base)} − ${points(-g.carried)} over van eerdere dagen`);
}

/** Today in a few words: what is left, or what tomorrow gets off. */
export function dayStatus(g: DayGoal): string {
  if (!g.reached) return t(`${points(g.goal - g.total)} to go`, `Nog ${points(g.goal - g.total)} te gaan`);
  if (g.balance === 0) return t("Today's goal reached", 'Dagdoel gehaald');
  const extra = points(-g.balance);
  return g.goal === 0
    ? t(`Nothing needed today; you are ${extra} points ahead`, `Vandaag hoeft niets; je staat ${extra} punten voor`)
    : t(`Today's goal reached; ${extra} comes off the next days`, `Dagdoel gehaald; ${extra} gaat van de volgende dagen af`);
}

/** An entry as shown on the device: a server entry, or one that only exists in the queue so far. */
export type ShownEntry = ActivityLog & { clientId: string | null; pending: boolean };

/**
 * The week as the user expects to see it: queued new entries added, queued edits applied, queued deletes left out,
 * queued step totals in place; totals recalculated from that.
 */
export function withPending(summary: ActivityWeekSummary, types: ActivityType[]): ActivityWeekSummary & { entries: ShownEntry[]; pendingCount: number } {
  const typeById = new Map(types.map((ty) => [ty.id, ty]));
  const inWeek = (date: string) => date >= summary.start && date <= summary.end;
  let entries: ShownEntry[] = summary.entries.map((e) => ({ ...e, pending: false }));
  let steps: DailySteps[] = [...summary.steps];
  let pendingCount = 0;

  for (const op of activityOpsAll()) {
    if (op.kind === 'create') {
      const type = typeById.get(op.body.activityTypeId);
      if (!type) continue;
      pendingCount++;
      entries.push({
        id: -op.seq,
        activityTypeId: type.id,
        name: type.name,
        category: type.category,
        performedOn: op.body.performedOn,
        durationMin: op.body.durationMin,
        metSnapshot: type.met,
        points: calculateActivityPoints(type.met, op.body.durationMin),
        kcal: estimateKcal(type.met, op.body.durationMin, summary.bodyWeightKg),
        source: 'manual',
        workoutSessionId: null,
        durationOverridden: false,
        clientId: op.clientId,
        note: op.body.note ?? '',
        pending: true,
      });
    } else if (op.kind === 'update') {
      pendingCount++;
      entries = entries.map((e) => {
        if (e.id !== op.id) return e;
        const type = op.body.activityTypeId !== undefined && op.body.activityTypeId !== e.activityTypeId ? typeById.get(op.body.activityTypeId) : undefined;
        const met = type?.met ?? e.metSnapshot;
        const durationMin = op.body.durationMin ?? e.durationMin;
        return {
          ...e,
          ...op.body,
          name: type?.name ?? e.name,
          category: type?.category ?? e.category,
          metSnapshot: met,
          durationMin,
          points: calculateActivityPoints(met, durationMin),
          kcal: estimateKcal(met, durationMin, summary.bodyWeightKg),
          pending: true,
        };
      });
    } else if (op.kind === 'delete') {
      pendingCount++;
      entries = entries.filter((e) => e.id !== op.id);
    } else if (op.kind === 'steps') {
      pendingCount++;
      steps = steps.filter((s) => s.date !== op.date);
      if (op.steps > 0) steps.push({ date: op.date, steps: op.steps, points: calculateStepPoints(op.steps), source: 'manual' });
    }
  }

  entries = entries.filter((e) => inWeek(e.performedOn)).sort((a, b) => b.performedOn.localeCompare(a.performedOn) || b.id - a.id);
  steps = steps.filter((s) => inWeek(s.date)).sort((a, b) => a.date.localeCompare(b.date));
  const totals = summarizeWeek(summary, entries, steps);
  return { ...summary, ...totals, entries, steps, pendingCount };
}
