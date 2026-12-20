import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { ACTIVITY_CATEGORIES, CUSTOM_MET_MAX, CUSTOM_MET_MIN, getWeekRange, isValidDate, isValidIsoWeek } from '../../shared/activityPoints.ts';
import {
  createCustomType,
  createLog,
  deleteLog,
  getActivitySettings,
  listActivityTypes,
  listLogs,
  putSteps,
  recentShortcuts,
  saveActivitySettings,
  TIME_RE,
  updateCustomType,
  updateLog,
  weekHistory,
  weekSummary,
} from '../services/activity.ts';

const idParam = z.object({ id: z.coerce.number().int() });
const date = z.string().refine(isValidDate, 'expected a date (YYYY-MM-DD)');
const weekQuery = z.object({ week: z.string().refine(isValidIsoWeek, 'expected an ISO week (2026-W52)').optional() });
const met = z.number().min(CUSTOM_MET_MIN).max(CUSTOM_MET_MAX).transform((m) => Math.round(m * 10) / 10);
const customType = z.object({ name: z.string().trim().min(1).max(80), category: z.enum(ACTIVITY_CATEGORIES), met }).strict();
const logFields = {
  activityTypeId: z.number().int(),
  performedOn: date,
  durationMin: z.number().int().min(1).max(1440),
  note: z.string().max(500),
};

/** Activity points: activity types, logged activities, steps, the week summary and history. */
export async function activityRoutes(app: FastifyInstance) {
  app.get('/api/activity-types', async (req) => {
    const { all } = z.object({ all: z.enum(['true', 'false']).optional() }).parse(req.query);
    return { types: await listActivityTypes(all === 'true') };
  });

  app.post('/api/activity-types', async (req) => ({ type: await createCustomType(customType.parse(req.body)) }));

  app.patch('/api/activity-types/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const patch = customType.partial().extend({ isActive: z.boolean().optional() }).strict().parse(req.body);
    return { type: await updateCustomType(id, patch) };
  });

  app.get('/api/activity-logs', async (req) => {
    const { week } = weekQuery.parse(req.query);
    return { entries: await listLogs(getWeekRange(week ?? new Date())) };
  });

  app.post('/api/activity-logs', async (req) => {
    const input = z
      .object({ ...logFields, note: logFields.note.optional(), clientId: z.string().min(8).max(64).optional() })
      .strict()
      .parse(req.body);
    return { entry: await createLog(input) };
  });

  app.patch('/api/activity-logs/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return { entry: await updateLog(id, z.object(logFields).partial().strict().parse(req.body)) };
  });

  app.delete('/api/activity-logs/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    await deleteLog(id);
    return { ok: true };
  });

  app.put('/api/steps/:date', async (req) => {
    const { date: day } = z.object({ date }).parse(req.params);
    const { steps } = z.object({ steps: z.number().int().min(0).max(200_000) }).strict().parse(req.body);
    return { steps: await putSteps(day, steps) };
  });

  app.get('/api/activity/summary', async (req) => {
    const { week } = weekQuery.parse(req.query);
    return { summary: await weekSummary(week ?? new Date()) };
  });

  app.get('/api/activity/history', async (req) => {
    const { weeks } = z.object({ weeks: z.coerce.number().int().min(1).max(104).default(12) }).parse(req.query);
    return { weeks: await weekHistory(weeks) };
  });

  app.get('/api/activity/shortcuts', async () => ({ shortcuts: await recentShortcuts() }));

  app.get('/api/activity/settings', async () => getActivitySettings());

  app.put('/api/activity/settings', async (req) =>
    saveActivitySettings(
      z
        .object({
          weeklyPointsGoal: z.number().int().min(50).max(10_000),
          defaultWorkoutActivityTypeId: z.number().int(),
          reminder: z.boolean(),
          reminderTime: z.string().regex(TIME_RE, 'expected a time (HH:MM)'),
          goalPush: z.boolean(),
        })
        .partial()
        .strict()
        .parse(req.body),
    ),
  );
}
