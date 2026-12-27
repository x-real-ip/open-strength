import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getProfile } from '../services/profile.ts';
import { editWorkout } from '../services/workoutEdit.ts';
import { deleteSet, discardWorkout, finishWorkout, getSummary, getToday, getWorkout, listWorkouts, reorderWorkout, startWorkout, upsertSet } from '../services/workouts.ts';

const idParam = z.object({ id: z.coerce.number() });

export async function workoutRoutes(app: FastifyInstance) {
  app.get('/api/today', async () => getToday(await getProfile()));

  app.get('/api/workouts', async () => ({ workouts: await listWorkouts(await getProfile()) }));

  app.post('/api/workouts', async (req) => {
    const { programDayId } = z.object({ programDayId: z.number().int() }).parse(req.body);
    const profile = await getProfile();
    const id = await startWorkout(programDayId, profile);
    return { workout: await getWorkout(id, profile) };
  });

  app.get('/api/workouts/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    return { workout: await getWorkout(id, await getProfile()) };
  });

  // Change a finished workout: sets and times. The advice and targets based on it are recalculated.
  app.put('/api/workouts/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    const profile = await getProfile();
    await editWorkout(id, req.body, profile);
    return { summary: await getSummary(id, profile) };
  });

  app.put('/api/workouts/:id/order', async (req) => {
    const { id } = idParam.parse(req.params);
    const { order, program } = z.object({ order: z.array(z.number().int()).max(50), program: z.boolean().default(false) }).parse(req.body);
    await reorderWorkout(id, order, program);
    return { workout: await getWorkout(id, await getProfile()) };
  });

  app.put('/api/workouts/:id/sets', async (req) => {
    const { id } = idParam.parse(req.params);
    await upsertSet(id, req.body);
    return { ok: true };
  });

  app.delete('/api/workouts/:id/sets/:peId/:setIndex', async (req) => {
    const p = z.object({ id: z.coerce.number(), peId: z.coerce.number(), setIndex: z.coerce.number() }).parse(req.params);
    await deleteSet(p.id, p.peId, p.setIndex);
    return { ok: true };
  });

  app.post('/api/workouts/:id/finish', async (req) => {
    const { id } = idParam.parse(req.params);
    return { summary: await finishWorkout(id, await getProfile()) };
  });

  app.get('/api/workouts/:id/summary', async (req) => {
    const { id } = idParam.parse(req.params);
    return { summary: await getSummary(id, await getProfile()) };
  });

  app.delete('/api/workouts/:id', async (req) => {
    const { id } = idParam.parse(req.params);
    await discardWorkout(id);
    return { ok: true };
  });
}
