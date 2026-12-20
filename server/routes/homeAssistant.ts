import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { langOf } from '../i18n.ts';
import { getProfile } from '../services/profile.ts';
import {
  ENTITY_RE,
  homeAssistantView,
  saveHomeAssistant,
  syncSteps,
  syncStepsIfDue,
  testHomeAssistant,
  unlinkHomeAssistant,
} from '../services/homeAssistant.ts';

/** Today asks for a sync when it opens; more often than this it just gets the stored totals. */
const OPEN_SYNC_INTERVAL_MS = 2 * 60_000;

/** The optional link with Home Assistant for the daily step total. The token is accepted but never returned. */
export async function homeAssistantRoutes(app: FastifyInstance) {
  const view = async () => homeAssistantView(langOf(await getProfile()));

  app.get('/api/home-assistant', view);

  app.put('/api/home-assistant', async (req) => {
    const body = z
      .object({
        url: z
          .string()
          .trim()
          .url()
          .regex(/^https?:\/\//i, 'expected an http(s) URL'),
        token: z.string().trim().min(10).max(2000),
        stepsEntity: z.string().trim().regex(ENTITY_RE, 'expected a sensor entity id, e.g. sensor.phone_daily_steps'),
      })
      .partial()
      .strict()
      .parse(req.body);
    await saveHomeAssistant(body);
    return view();
  });

  app.delete('/api/home-assistant', async () => {
    await unlinkHomeAssistant();
    return view();
  });

  app.post('/api/home-assistant/test', async () => testHomeAssistant());

  app.post('/api/home-assistant/sync', async (req) => {
    const { force } = z.object({ force: z.boolean().default(false) }).parse(req.body ?? {});
    return force ? syncSteps() : syncStepsIfDue(OPEN_SYNC_INTERVAL_MS);
  });
}
