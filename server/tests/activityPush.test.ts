// Movement notifications: the evening reminder when behind the pace, and the weekly goal. A fixed week in March 2026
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

test('the evening reminder: once a day, only when behind the pace, within three hours of the time', async () => {
  await call('PUT', '/api/steps/2026-03-02', { steps: 10_000 });

  assert.deepEqual(await activityPushTick(at('2026-03-04', '19:59')), [], 'not before the reminder time');
  // Wednesday: 300 points would be on pace, 100 is behind. 600 to go over 5 days is 120 today; nothing was logged
  // by hand yet, so the suggestion is walking (3.5 MET): 120 minutes.
  const [reminder] = await activityPushTick(at('2026-03-04', '20:00'));
  assert.equal(reminder.kind, 'reminder');
  assert.equal(reminder.title, 'Time to move');
  assert.match(reminder.body, /^600 points to go this week\. About 120 today keeps you on track, for example 120 min /);
  assert.deepEqual(pushed.at(-1), { title: 'Time to move', body: reminder.body, tag: 'activity-reminder' });
  assert.deepEqual(await activityPushTick(at('2026-03-04', '20:30')), [], 'once a day');

  // Thursday, after an hour of cycling to work: 217 of the 400 on pace. 483 over 4 days is 121 today; the activity
  // logged by hand last is suggested: 63 minutes of cycling (6.8 MET) earn 122.
  await call('POST', '/api/activity-logs', { activityTypeId: byCode('01011').id, performedOn: '2026-03-05', durationMin: 60 });
  const [thursday] = await activityPushTick(at('2026-03-05', '20:01'));
  assert.match(thursday.body, /^483 points to go this week\. About 121 today keeps you on track, for example 63 min Cycling, commute\.$/);

  // Friday the server only gets to it late at night: skipped, and not sent later that night either.
  const before = pushed.length;
  assert.deepEqual(await activityPushTick(at('2026-03-06', '23:30')), []);
  assert.deepEqual(await activityPushTick(at('2026-03-06', '23:59')), []);
  assert.equal(pushed.length, before);
});

test('the goal notification goes out once a week, and the reminder stays quiet after it', async () => {
  await call('PUT', '/api/steps/2026-03-07', { steps: 60_000 });
  const [goal] = await activityPushTick(at('2026-03-07', '10:00'));
  assert.deepEqual(goal, { kind: 'goal', title: 'Weekly goal reached', body: '817 points this week.' });
  assert.deepEqual(await activityPushTick(at('2026-03-07', '10:01')), []);
  assert.deepEqual(await activityPushTick(at('2026-03-07', '20:00')), [], 'goal reached: no reminder');
});

test('switched off, nothing is sent; on a first run a goal already reached is not news', async () => {
  await call('PUT', '/api/activity/settings', { reminder: false, goalPush: false });
  await run("DELETE FROM settings WHERE key = 'activity_push'");
  assert.deepEqual(await activityPushTick(at('2026-03-08', '20:00')), []);

  await call('PUT', '/api/activity/settings', { reminder: true, goalPush: true });
  assert.deepEqual(await activityPushTick(at('2026-03-08', '10:00')), [], 'reached before the first run');
  // The next week starts from zero: Monday evening, 0 of 100 on pace.
  const [monday] = await activityPushTick(at('2026-03-09', '20:00'));
  assert.match(monday.body, /^700 points to go this week\. About 100 today/);
});
