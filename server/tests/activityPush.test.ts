// Movement notifications: the evening reminder when today's goal is not reached, and the goal itself. A fixed week in March 2026
// (Monday 2 – Sunday 8, Amsterdam is UTC+1), with the push service replaced by a recorder.
import crypto from 'node:crypto';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './helpers.ts';

process.env.WEB_DIR = '/nonexistent';
const testDb = await startTestDb();
delete process.env.AI_API_KEY;

const { openDb, closeDb, run } = await import('../db.ts');
const { initAuth } = await import('../auth.ts');
const { buildApp } = await import('../app.ts');
const { setPushSender } = await import('../services/push.ts');
const { activityPushTick } = await import('../services/activityPush.ts');

await openDb(testDb.url);
await initAuth();
const app = await buildApp();
after(async () => {
  await app.close();
  await closeDb();
  await testDb.stop();
});

const call = async (method: string, url: string, payload?: unknown) => {
  const res = await app.inject({ method: method as any, url, payload: payload as any });
  return { status: res.statusCode, body: res.json() };
};

const pushed: { title: string; body: string; tag: string }[] = [];
setPushSender(async (_sub, payload) => {
  pushed.push(JSON.parse(payload));
  return 201;
});
const ecdh = crypto.createECDH('prime256v1');
const keys = { p256dh: ecdh.generateKeys().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
await call('POST', '/api/push/subscriptions', { endpoint: 'https://push.example/phone', keys });

const types = (await call('GET', '/api/activity-types')).body.types as any[];
const byCode = (code: string) => types.find((t) => t.compendiumCode === code);
/** An instant given as Amsterdam wall-clock time in this winter week. */
const at = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`);

// The daily goal (100) counts from the Monday.
await run("UPDATE settings SET value = (value::jsonb || $1::jsonb)::text WHERE key = 'activity'", [JSON.stringify({ dailyGoals: [{ from: '2026-03-02', points: 100 }] })]);

test('settings: reminder at 20:00 and the goal notification are on by default; the time is validated', async () => {
  const s = (await call('GET', '/api/activity/settings')).body;
  assert.equal(s.reminder, true);
  assert.equal(s.reminderTime, '20:00');
  assert.equal(s.goalPush, true);
  assert.equal((await call('PUT', '/api/activity/settings', { reminderTime: '24:00' })).status, 400);
  assert.equal((await call('PUT', '/api/activity/settings', { reminderTime: '7:30' })).status, 400);
  assert.equal((await call('PUT', '/api/activity/settings', { reminderTime: '21:15' })).body.reminderTime, '21:15');
  await call('PUT', '/api/activity/settings', { reminderTime: '20:00' });
});

test('the evening reminder: once a day, only when the goal is not reached, within three hours of the time', async () => {
  await call('PUT', '/api/steps/2026-03-02', { steps: 10_000 });

  assert.deepEqual(await activityPushTick(at('2026-03-04', '19:59')), [], 'not before the reminder time');
  // Monday was on goal, Tuesday had nothing: Wednesday asks for 200. Nothing was logged by hand yet, so the suggestion
  // is walking (3.5 MET): 200 minutes.
  const [reminder] = await activityPushTick(at('2026-03-04', '20:00'));
  assert.equal(reminder.kind, 'reminder');
  assert.equal(reminder.title, 'Time to move');
  assert.match(reminder.body, /^200 points to go for today's goal of 200, for example 200 min .*What you fall short is added to tomorrow\.$/);
  assert.deepEqual(pushed.at(-1), { title: 'Time to move', body: reminder.body, tag: 'activity-reminder' });
  assert.deepEqual(await activityPushTick(at('2026-03-04', '20:30')), [], 'once a day');

  // Thursday, after an hour of cycling to work: 117 of 300. The activity logged by hand last is suggested for the other
  // 183: 94 minutes of cycling (6.8 MET).
  await call('POST', '/api/activity-logs', { activityTypeId: byCode('01011').id, performedOn: '2026-03-05', durationMin: 60 });
  const [thursday] = await activityPushTick(at('2026-03-05', '20:01'));
  assert.match(thursday.body, /^183 points to go for today's goal of 300, for example 94 min Cycling, commute\. /);

  // Friday the server only gets to it late at night: skipped, and not sent later that night either.
  const before = pushed.length;
  assert.deepEqual(await activityPushTick(at('2026-03-06', '23:30')), []);
  assert.deepEqual(await activityPushTick(at('2026-03-06', '23:59')), []);
  assert.equal(pushed.length, before);
});

test('the goal notification goes out once a day, and the reminder stays quiet after it', async () => {
  // 183 short on Thursday and nothing on Friday: Saturday asks for 383.
  await call('PUT', '/api/steps/2026-03-07', { steps: 60_000 });
  const [goal] = await activityPushTick(at('2026-03-07', '10:00'));
  assert.deepEqual(goal, { kind: 'goal', title: "Today's goal reached", body: '600 of 383 points today.' });
  assert.deepEqual(await activityPushTick(at('2026-03-07', '10:01')), []);
  assert.deepEqual(await activityPushTick(at('2026-03-07', '20:00')), [], 'goal reached: no reminder');
});

test('a day covered by a surplus sends nothing; what is left of it lowers the next goal', async () => {
  // Saturday had 217 extra: Sunday and Monday ask for nothing, Tuesday for the other 83.
  assert.deepEqual(await activityPushTick(at('2026-03-08', '20:00')), []);
  assert.deepEqual(await activityPushTick(at('2026-03-09', '20:00')), []);
  const [tuesday] = await activityPushTick(at('2026-03-10', '20:00'));
  assert.match(tuesday.body, /^83 points to go for today's goal of 83, /);
  await call('PUT', '/api/steps/2026-03-10', { steps: 8_300 });
  const [goal] = await activityPushTick(at('2026-03-10', '21:00'));
  assert.equal(goal.body, "83 of 83 points today. That's 4 days in a row.");
});

test('switched off, nothing is sent; on a first run a goal already reached is not news', async () => {
  await call('PUT', '/api/activity/settings', { reminder: false, goalPush: false });
  await run("DELETE FROM settings WHERE key = 'activity_push'");
  assert.deepEqual(await activityPushTick(at('2026-03-11', '20:00')), []);
  await call('PUT', '/api/activity/settings', { reminder: true, goalPush: true });
  assert.deepEqual(await activityPushTick(at('2026-03-10', '10:00')), [], 'reached before the first run');
  // State from when the goal was weekly counts as a first run for the goal.
  await run("UPDATE settings SET value = $1 WHERE key = 'activity_push'", [JSON.stringify({ reminderOn: '2026-03-10', goalWeek: '2026-W10' })]);
  assert.deepEqual(await activityPushTick(at('2026-03-10', '10:01')), []);
});
