// The next gym workout as one of the ways to earn points: offered in the log sheet and on Today.
import { useNavigate } from 'react-router-dom';
import type { TodayResponse } from '@shared/types.ts';
import { api } from './api.ts';
import type { GymStart } from './components/ActivitySheet.tsx';
import { toast } from './components/ui.tsx';
import { t } from './i18n.ts';

/** What "Start gym workout" does with this state: carry on with the open workout, or start the next one. */
export function useGymStart(today: TodayResponse | null | undefined): GymStart | null {
  const navigate = useNavigate();
  if (!today) return null;
  if (today.inProgressWorkoutId) {
    const id = today.inProgressWorkoutId;
    return { name: t('Workout in progress', 'Training bezig'), sub: t('carry on', 'ga verder'), onStart: () => navigate(`/workout/${id}`) };
  }
  const { program, nextDay } = today;
  if (!program || !nextDay || program.isComplete) return null;
  return {
    name: nextDay.name,
    sub: t(`Workout ${program.workoutNumber} of ${program.totalWorkouts}`, `Training ${program.workoutNumber} van ${program.totalWorkouts}`),
    onStart: () => {
      api
        .startWorkout(nextDay.id)
        .then(({ workout }) => navigate(`/workout/${workout.id}`))
        .catch((e: Error) => toast(e.message));
    },
  };
}
