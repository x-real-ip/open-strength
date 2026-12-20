// Daily steps from Home Assistant, against a small fake Home Assistant: the link settings, the test call, and how
// the sensor's history becomes one total per day (typed-in totals win).
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startTestDb } from './helpers.ts';

process.env.WEB_DIR = '/nonexistent';
const testDb = await startTestDb();
delete process.env.AI_API_KEY;

const { openDb, closeDb } = await import('../db.ts');
const { initAuth } = await import('../auth.ts');
const { buildApp } = await import('../app.ts');
const { syncSteps } = await import('../services/homeAssistant.ts');

await openDb(testDb.url);
await initAuth();
const app = await buildApp();

// --- A fake Home Assistant ---
const TOKEN = 'good-token-1234567890';
const ENTITY = 'sensor.phone_daily_steps';
let history: { state: string; last_changed: string }[] = [];
const requests: URL[] = [];
const ha = http.createServer((req, res) => {
  const url = new URL(req.url!, 'http://ha');
  requests.push(url);
  const send = (status: number, body: unknown) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  };
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: 'Unauthorized' });
  if (url.pathname === `/api/states/${ENTITY}`) return send(200, { state: '2719', attributes: { unit_of_measurement: 'steps', friendly_name: 'Phone Daily steps' } });
  if (url.pathname.startsWith('/api/states/')) return send(404, { message: 'Entity not found.' });
  if (url.pathname.startsWith('/api/history/period/')) return send(200, [history]);
  send(404, {});
});
await new Promise<void>((resolve) => ha.listen(0, '127.0.0.1', resolve));
const haUrl = `http://127.0.0.1:${(ha.address() as AddressInfo).port}`;

after(async () => {
  ha.close();
  await app.close();
  await closeDb();
  await testDb.stop();
});

const call = async (method: string, url: string, payload?: unknown) => {
  const res = await app.inject({ method: method as any, url, payload: payload as any });
  return { status: res.statusCode, body: res.json() };
};
/** Amsterdam wall-clock time in March 2026 (UTC+1) as Home Assistant writes it (UTC). */
const at = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`).toISOString().replace('Z', '+00:00');

test('the link: validated, the token is never returned, and the test call reads the sensor', async () => {
  assert.equal((await call('GET', '/api/home-assistant')).body.linked, false);
  assert.deepEqual((await call('POST', '/api/home-assistant/sync', {})).body, { linked: false, updated: 0 });
  assert.equal((await call('POST', '/api/home-assistant/test')).status, 400);

  assert.equal((await call('PUT', '/api/home-assistant', { url: 'ftp://ha.local' })).status, 400);
  assert.equal((await call('PUT', '/api/home-assistant', { stepsEntity: 'light.kitchen' })).status, 400);
  assert.equal((await call('PUT', '/api/home-assistant', { token: 'short' })).status, 400);

  const saved = await call('PUT', '/api/home-assistant', { url: `${haUrl}/`, token: 'wrong-token-123456', stepsEntity: ENTITY });
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body, { url: haUrl, stepsEntity: ENTITY, tokenSet: true, linked: true, lastSync: null });
  assert.doesNotMatch(JSON.stringify(saved.body), /token-123/);

  const refused = await call('POST', '/api/home-assistant/test');
  assert.equal(refused.status, 502);
  assert.match(refused.body.error, /refused the token/);

  // A new token alone keeps the URL and the sensor.
  await call('PUT', '/api/home-assistant', { token: TOKEN });
  assert.deepEqual((await call('POST', '/api/home-assistant/test')).body, { state: '2719', unit: 'steps', name: 'Phone Daily steps' });
  await call('PUT', '/api/home-assistant', { stepsEntity: 'sensor.other_steps' });
  assert.match((await call('POST', '/api/home-assistant/test')).body.error, /does not know sensor\.other_steps/);
  await call('PUT', '/api/home-assistant', { stepsEntity: ENTITY });
});

test('sync: the last value of each day; late resets, unavailable states and typed-in totals', async () => {
  // Monday was typed in by hand; that stays.
  await call('PUT', '/api/steps/2026-03-02', { steps: 5000 });
  history = [
    { state: '9000', last_changed: at('2026-02-25', '21:00') }, // the state at the start: an earlier day, left out
    { state: '6000', last_changed: at('2026-03-02', '20:00') },
    { state: '1200', last_changed: at('2026-03-03', '08:00') },
    { state: '8400', last_changed: at('2026-03-03', '21:00') },
    // Wednesday: yesterday's total reported just after midnight, then the reset.
    { state: '8400', last_changed: at('2026-03-04', '00:05') },
    { state: '0', last_changed: at('2026-03-04', '00:20') },
    { state: '5300', last_changed: at('2026-03-04', '12:00') },
    { state: '11000', last_changed: at('2026-03-04', '20:00') },
    { state: 'unavailable', last_changed: at('2026-03-04', '22:00') },
    { state: '2719', last_changed: at('2026-03-05', '09:00') },
  ];
  const now = new Date('2026-03-05T12:00:00+01:00');
  assert.deepEqual(await syncSteps(now), { linked: true, updated: 3 });

  const query = requests.findLast((r) => r.pathname.startsWith('/api/history/period/'))!;
  assert.equal(query.searchParams.get('filter_entity_id'), ENTITY);
  assert.ok(query.searchParams.has('minimal_response') && query.searchParams.has('no_attributes'));
  assert.ok(Date.parse(decodeURIComponent(query.pathname.split('/').pop()!)) < Date.parse('2026-02-27T00:00:00+01:00'), 'starts before the first of the 7 days');

  const summary = (await call('GET', '/api/activity/summary?week=2026-W10')).body.summary;
  assert.deepEqual(summary.steps, [
    { date: '2026-03-02', steps: 5000, points: 50, source: 'manual' },
    { date: '2026-03-03', steps: 8400, points: 84, source: 'home_assistant' },
    { date: '2026-03-04', steps: 11000, points: 110, source: 'home_assistant' },
    { date: '2026-03-05', steps: 2719, points: 27, source: 'home_assistant' },
  ]);

  assert.deepEqual(await syncSteps(now), { linked: true, updated: 0 }, 'nothing new');
  history.push({ state: '3500', last_changed: at('2026-03-05', '11:30') });
  assert.deepEqual(await syncSteps(now), { linked: true, updated: 1 });

  // Clearing the typed-in total gives the day back to Home Assistant.
  await call('PUT', '/api/steps/2026-03-02', { steps: 0 });
  assert.deepEqual(await syncSteps(now), { linked: true, updated: 1 });
  const after = (await call('GET', '/api/activity/summary?week=2026-W10')).body.summary.steps;
  assert.deepEqual(after[0], { date: '2026-03-02', steps: 6000, points: 60, source: 'home_assistant' });
  assert.equal(after[3].steps, 3500);

  const view = (await call('GET', '/api/home-assistant')).body;
  assert.equal(view.lastSync.ok, true);
  assert.equal(view.lastSync.updated, 1);
});

test('a failed sync is kept for Profile; unlinking stops it', async () => {
  await call('PUT', '/api/home-assistant', { token: 'expired-token-12345' });
  assert.deepEqual((await call('POST', '/api/home-assistant/sync', { force: true })).body, { linked: true, updated: 0 });
  const view = (await call('GET', '/api/home-assistant')).body;
  assert.equal(view.lastSync.ok, false);
  assert.match(view.lastSync.message, /refused the token/);

  assert.equal((await call('DELETE', '/api/home-assistant')).body.linked, false);
  assert.deepEqual((await call('POST', '/api/home-assistant/sync', { force: true })).body, { linked: false, updated: 0 });
});
