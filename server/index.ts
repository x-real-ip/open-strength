import { buildApp } from './app.ts';
import { initAuth } from './auth.ts';
import { config } from './config.ts';
import { aiConfigured, getAiSettings, loadAiSettings } from './services/aiSettings.ts';
import { closeDb, openDb } from './db.ts';
import { linked } from './services/nutrilog.ts';
import { startActivityPush, stopActivityPush } from './services/activityPush.ts';
import { startStepsSync, stopStepsSync } from './services/homeAssistant.ts';

await openDb(undefined, { migrate: config.migrateOnStart });
await initAuth();
await loadAiSettings();
const app = await buildApp({ logger: { level: config.logLevel } });

app.log.info(
  `AI: ${aiConfigured() ? `${getAiSettings().provider} (${getAiSettings().model})` : 'not configured, using rule-based programs'}; auth: ${config.auth.mode}`,
);

await app.listen({ port: config.port, host: config.host });

if (linked()) app.log.info(`Open Nutrilog: ${config.integration.nutrilogUrl}`);

// Movement notifications: the evening reminder and the weekly goal (services/activityPush.ts).
startActivityPush((msg) => app.log.warn(msg));
// Daily steps from Home Assistant when linked, every 15 minutes (services/homeAssistant.ts).
startStepsSync((msg) => app.log.info(msg));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    // Stop accepting requests, let in-flight ones finish, then close the pool.
    stopActivityPush();
    stopStepsSync();
    await app.close();
    await closeDb();
    process.exit(0);
  });
}
