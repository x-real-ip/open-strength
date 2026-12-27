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
  dayGoals,
  localTime,
  minutesForPoints,
  lastWeeks,
  localDate,
  pointsGroupOf,
  summarizeWeek,
  weekGoals,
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

test('daily goal: a shortfall is added to the next day, a surplus is taken off', () => {
  const days = (...totals: number[]) => totals.map((total, i) => ({ date: addDays('2026-12-21', i), total, base: 100 }));
  const goals = (totals: number[], today = '2026-12-31', carriedIn = 0) => dayGoals(days(...totals), today, carriedIn).days.map((d) => d.goal);
  assert.deepEqual(goals([100, 100, 100]), [100, 100, 100], 'exactly on the goal: nothing carries over');
  assert.deepEqual(goals([60, 0, 0]), [100, 140, 240], '40 short makes 140, then nothing done makes 240');
  assert.deepEqual(goals([130, 0]), [100, 70], '30 extra makes 70');
  assert.deepEqual(goals([350, 0, 0, 0]), [100, 0, 0, 50], 'a big surplus covers several days, until it is used up');
  assert.deepEqual(goals([0], '2026-12-31', 45), [145], 'carries over the week boundary');
  assert.deepEqual(goals([50, 999, 0], '2026-12-22'), [100, 150], 'days after today have no goal yet');

  const [first, second] = dayGoals(days(350, 0), '2026-12-31').days;
  assert.deepEqual([first.carried, first.balance, first.reached], [0, -250, true]);
  assert.deepEqual([second.carried, second.goal, second.balance, second.reached], [-250, 0, -150, true]);
  const now = (total: number) => dayGoals(days(60, total), '2026-12-22').days[1];
  assert.equal(now(0).goal, now(500).goal, "logging today does not move today's goal");
});

test('daily goal: days before it started do not count, and a new goal counts from its own day', () => {
  const day = (i: number, total: number, base: number | null) => ({ date: addDays('2026-12-21', i), total, base });
  assert.deepEqual(
    dayGoals([day(0, 0, null), day(1, 500, null), day(2, 80, 100), day(3, 0, 50)], '2026-12-31').days.map((d) => [d.date, d.goal]),
    [['2026-12-23', 100], ['2026-12-24', 70]],
  );
});

test('streak: days in a row with the goal reached; today only adds', () => {
  const streak = (totals: number[], today: string, streakIn = 0) => dayGoals(totals.map((total, i) => ({ date: addDays('2026-12-21', i), total, base: 100 })), today, 0, streakIn).streak;
  assert.equal(streak([], '2026-12-21'), 0);
  assert.equal(streak([100, 100, 20], '2026-12-23', 3), 5, 'today below its goal does not break it');
  assert.equal(streak([100, 100, 100], '2026-12-23', 3), 6);
  assert.equal(streak([100, 20, 180], '2026-12-23', 3), 1, 'made up for the day before');
  assert.equal(streak([100, 20, 100], '2026-12-24'), 0);
  assert.equal(streak([300, 0, 0], '2026-12-23'), 3, 'a day covered by a surplus counts');
});

test('a summary cached on a device before the daily goal has no goals', () => {
  assert.deepEqual(weekGoals({ days: [{ date: '2026-12-21', total: 50 }] }, '2026-12-21'), { days: [], streak: 0, carried: 0 });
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
