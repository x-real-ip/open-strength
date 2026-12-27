import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateActivityPoints,
  calculateStepPoints,
  daysOf,
  estimateKcal,
  getWeekRange,
  isoWeekOf,
  isValidIsoWeek,
  addDays,
  behindPace,
  goalStreak,
  localTime,
  minutesForPoints,
  lastWeeks,
  localDate,
  pointsGroupOf,
  summarizeWeek,
  todayPointsGoal,
  workoutDurationMinutes,
} from '../../shared/activityPoints.ts';

test('step points: 10,000 steps are 100 points', () => {
  assert.equal(calculateStepPoints(10_000), 100);
  assert.equal(calculateStepPoints(149), 1);
  assert.equal(calculateStepPoints(150), 2);
  assert.equal(calculateStepPoints(0), 0);
  assert.equal(calculateStepPoints(-5), 0);
});

test('activity points: MET × minutes / 3.5, rounded per entry', () => {
  assert.equal(calculateActivityPoints(3.5, 100), 100, '100 min 17160 walking, leisure');
  assert.equal(calculateActivityPoints(5.8, 30), 50, '30 min 02055 strength circuit with supersets');
  assert.equal(calculateActivityPoints(3.5, 30), 30, '30 min 02054 strength training, multiple exercises');
  assert.equal(calculateActivityPoints(6.8, 60), 117, '60 min 01011 cycling, commute');
  assert.equal(calculateActivityPoints(3.5, 1), 1, '1 point = 1 minute at 3.5 MET');
  assert.equal(calculateActivityPoints(5.8, 0), 0);
  assert.equal(calculateActivityPoints(0, 30), 0);
});

test('kcal: 30 min at 5.8 MET at 80 kg is 244 kcal; nothing without a weight', () => {
  assert.equal(estimateKcal(5.8, 30, 80), 244);
  assert.equal(estimateKcal(5.8, 30, null), null);
  assert.equal(estimateKcal(5.8, 30, 0), null);
});

test('workout duration comes from start and finish, clamped to 5–180 minutes', () => {
  assert.equal(workoutDurationMinutes('2026-12-14T18:00:00Z', '2026-12-14T18:52:20Z'), 52);
  assert.equal(workoutDurationMinutes('2026-12-14T18:00:00Z', '2026-12-14T18:01:00Z'), 5);
  assert.equal(workoutDurationMinutes('2026-12-14T18:00:00Z', '2026-12-15T09:00:00Z'), 180, 'forgot to finish');
});

test('categories map onto the week groups', () => {
  assert.equal(pointsGroupOf('strength'), 'strength');
  for (const c of ['walking', 'running', 'cycling', 'conditioning'] as const) assert.equal(pointsGroupOf(c), 'cardio');
  assert.equal(pointsGroupOf('mobility'), 'other');
  assert.equal(pointsGroupOf('other'), 'other');
});

test('weeks are ISO weeks, Monday to Sunday, in Amsterdam time', () => {
  // Sunday 2026-12-13 23:30 and Monday 2026-12-14 00:30 in Amsterdam (CET, UTC+1).
  const sunday = getWeekRange(new Date('2026-12-13T22:30:00Z'));
  const monday = getWeekRange(new Date('2026-12-13T23:30:00Z'));
  assert.equal(sunday.week, '2026-W50');
  assert.equal(monday.week, '2026-W51');
  assert.deepEqual(monday, { week: '2026-W51', start: '2026-12-14', end: '2026-12-20' });
  // In UTC both instants are still Sunday: the time zone decides.
  assert.equal(localDate('2026-12-13T23:30:00Z'), '2026-12-14');

  assert.deepEqual(getWeekRange('2026-W52'), { week: '2026-W52', start: '2026-12-21', end: '2026-12-27' });
  assert.deepEqual(getWeekRange('2026-12-27'), getWeekRange('2026-W52'));
  assert.deepEqual(daysOf(getWeekRange('2026-W52')), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27']);
});

test('week boundaries hold around the summer and winter time changes', () => {
  // Summer time starts Sunday 2026-03-29 (02:00 → 03:00): Sunday 23:30 CEST is 21:30 UTC.
  assert.equal(getWeekRange(new Date('2026-03-29T21:30:00Z')).week, '2026-W13');
  assert.equal(getWeekRange(new Date('2026-03-29T22:30:00Z')).week, '2026-W14');
  // Winter time starts Sunday 2026-10-25 (03:00 → 02:00): Sunday 23:30 CET is 22:30 UTC.
  assert.equal(getWeekRange(new Date('2026-10-25T22:30:00Z')).week, '2026-W43');
  assert.equal(getWeekRange(new Date('2026-10-25T23:30:00Z')).week, '2026-W44');
  // The night of the change itself stays on Sunday.
  assert.equal(localDate('2026-10-25T00:30:00Z'), '2026-10-25');
  assert.equal(localDate('2026-03-29T00:30:00Z'), '2026-03-29');
});

test('ISO week numbering across year ends, including week 53', () => {
  assert.equal(isoWeekOf('2026-12-31'), '2026-W53');
  assert.equal(isoWeekOf('2027-01-03'), '2026-W53');
  assert.equal(isoWeekOf('2027-01-04'), '2027-W01');
  assert.equal(isoWeekOf('2025-12-29'), '2026-W01');
  assert.equal(isValidIsoWeek('2026-W53'), true);
  assert.equal(isValidIsoWeek('2025-W53'), false);
  assert.equal(isValidIsoWeek('2026-W00'), false);
  assert.throws(() => getWeekRange('2025-W53'), RangeError);
  assert.throws(() => getWeekRange('2026-02-30'), RangeError);
});

test('lastWeeks ends with the current week, oldest first', () => {
  const weeks = lastWeeks(12, '2026-12-20');
  assert.equal(weeks.length, 12);
  assert.equal(weeks[11].week, '2026-W51');
  assert.equal(weeks[0].week, '2026-W40');
  assert.equal(lastWeeks(3, '2027-01-05').map((w) => w.week).join(','), '2026-W52,2026-W53,2027-W01');
});

test('local clock time and the minutes it takes to earn some points', () => {
  assert.equal(localTime('2026-12-20T19:05:00Z'), '20:05', 'winter: UTC+1');
  assert.equal(localTime('2026-07-01T22:30:00Z'), '00:30', 'summer: UTC+2, past midnight');
  assert.equal(minutesForPoints(6.8, 117), 60, 'an hour of cycling to work is 117 points');
  assert.equal(minutesForPoints(3.5, 90), 90);
  assert.equal(minutesForPoints(6.8, 1), 1);
  assert.equal(minutesForPoints(5, 0), 0);
  for (const [met, points] of [[2.3, 13], [9.3, 93], [4.8, 77]]) {
    const m = minutesForPoints(met, points);
    assert.ok(Math.round((met * m) / 3.5) >= points && Math.round((met * (m - 1)) / 3.5) < points, `${met} MET, ${points} points`);
  }
});

test('behind the pace: fewer points than an even share of the goal so far', () => {
  assert.equal(behindPace(299, 700, 3), true, 'Wednesday: 300 is on pace');
  assert.equal(behindPace(300, 700, 3), false);
  assert.equal(behindPace(699, 700, 7), true);
  assert.equal(behindPace(0, 700, 1), true);
});

test("today's goal: what is left of the week over the days left, fixed for the day", () => {
  const days = getWeekRange('2026-W52');
  const week = (totals: number[]) => totals.map((total, i) => ({ date: addDays(days.start, i), total }));
  assert.equal(todayPointsGoal(700, week([0, 0, 0, 0, 0, 0, 0]), '2026-12-21'), 100, 'Monday, nothing yet: 700 / 7');
  assert.equal(todayPointsGoal(700, week([150, 50, 0, 0, 0, 0, 0]), '2026-12-23'), 100, 'Wednesday: (700 - 200) / 5');
  assert.equal(todayPointsGoal(700, week([150, 50, 0, 0, 0, 0, 0]), '2026-12-22'), 92, 'Tuesday: (700 - 150) / 6, rounded up');
  assert.equal(
    todayPointsGoal(700, week([150, 50, 300, 0, 0, 0, 0]), '2026-12-23'),
    todayPointsGoal(700, week([150, 50, 0, 0, 0, 0, 0]), '2026-12-23'),
    "logging today does not move today's goal",
  );
  assert.equal(todayPointsGoal(700, week([400, 400, 0, 0, 0, 0, 0]), '2026-12-23'), 0, 'weekly goal already reached');
  assert.equal(todayPointsGoal(700, week([100, 100, 100, 100, 100, 100, 0]), '2026-12-27'), 100, 'Sunday: the rest of the week');
  assert.equal(todayPointsGoal(700, week([0, 0, 0, 0, 0, 0, 0]), '2026-12-28'), 0, 'today outside the week');
});

test('streak: weeks in a row with the goal reached; the week in progress only adds', () => {
  const w = (points: number) => ({ points, goal: 700 });
  assert.equal(goalStreak([]), 0);
  assert.equal(goalStreak([w(800), w(650), w(700), w(900)]), 2, 'counted back from the last week, up to the first miss');
  assert.equal(goalStreak([w(800), w(699)]), 0);
  assert.equal(goalStreak([w(800), w(900)], w(100)), 2, 'a week in progress below the goal does not break it');
  assert.equal(goalStreak([w(800), w(900)], w(700)), 3);
  assert.equal(goalStreak([w(500)], w(750)), 1);
});

test('a week adds up per day and per group; entries outside the week are left out', () => {
  const range = getWeekRange('2026-W51');
  const week = summarizeWeek(
    range,
    [
      { performedOn: '2026-12-14', points: 50, category: 'strength' },
      { performedOn: '2026-12-14', points: 117, category: 'cycling' },
      { performedOn: '2026-12-20', points: 13, category: 'mobility' },
      { performedOn: '2026-12-21', points: 999, category: 'running' },
    ],
    [{ date: '2026-12-15', points: 100 }],
  );
  assert.equal(week.total, 280);
  assert.deepEqual(week.byGroup, { steps: 100, cardio: 117, strength: 50, other: 13 });
  assert.equal(week.days.length, 7);
  assert.deepEqual(week.days[0], { date: '2026-12-14', total: 167, byGroup: { steps: 0, cardio: 117, strength: 50, other: 0 } });
  assert.equal(week.days[6].total, 13);
});
