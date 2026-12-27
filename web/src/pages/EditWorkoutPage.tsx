import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { WorkoutExercise } from '@shared/types.ts';
import { api, type WorkoutEdit } from '../api.ts';
import { IconClose } from '../components/Icons.tsx';
import { ErrorState, Loading, toast, useLoad } from '../components/ui.tsx';
import { repRange } from '../format.ts';
import { t } from '../i18n.ts';

type EditSet = WorkoutEdit['exercises'][number]['sets'][number];

/** ISO time as the value of a datetime-local input, in this device's time zone. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Change a finished workout: sets, start and end. The server recalculates the advice that was based on it. */
export default function EditWorkoutPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => api.workout(id), [id]);
  const [sets, setSets] = useState<Record<number, EditSet[]>>({});
  // Null while untouched, so the seconds of the original times stay.
  const [start, setStart] = useState<string | null>(null);
  const [end, setEnd] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const workout = data?.workout;

  useEffect(() => {
    if (!workout) return;
    if (workout.status !== 'completed') {
      navigate(`/workout/${id}`, { replace: true });
      return;
    }
    setSets(Object.fromEntries(workout.exercises.map((e) => [e.programExerciseId, e.logged.map(({ weight, reps, rir, completed }) => ({ weight, reps, rir, completed }))])));
  }, [workout, id, navigate]);

  if (loading && !data) return <Loading />;
  if (error || !workout) return <ErrorState message={error ?? t('Not found', 'Niet gevonden')} onRetry={reload} />;

  const summary = `/workout/${id}/summary`;
  const update = (ex: WorkoutExercise, next: EditSet[]) => {
    setSets((cur) => ({ ...cur, [ex.programExerciseId]: next }));
    setDirty(true);
  };
  const valid = Object.values(sets).every((list) => list.every((s) => Number.isFinite(s.weight) && Number.isFinite(s.reps))) && start !== '' && end !== '';

  const save = async () => {
    setSaving(true);
    setFormError(null);
    try {
      await api.editWorkout(id, {
        ...(start !== null && { startedAt: new Date(start).toISOString() }),
        ...(end !== null && { finishedAt: new Date(end).toISOString() }),
        exercises: Object.entries(sets).map(([peId, list]) => ({ programExerciseId: Number(peId), sets: list })),
      });
      toast(t('Workout changed', 'Training gewijzigd'));
      navigate(summary, { replace: true });
    } catch (e) {
      setFormError((e as Error).message);
      setSaving(false);
    }
  };

  const leave = () => {
    if (dirty && !confirm(t('Leave without saving your changes?', 'Weggaan zonder je wijzigingen op te slaan?'))) return;
    navigate(summary, { replace: true });
  };

  return (
    <main className="page no-nav">
      <div className="page-head">
        <div>
          <div className="muted small">{t('Edit workout', 'Training bewerken')}</div>
          <h1>{workout.dayName}</h1>
        </div>
        <button className="icon-btn" onClick={leave} aria-label={t('Cancel', 'Annuleren')}>
          <IconClose />
        </button>
      </div>
      <p className="muted small" style={{ marginTop: 0 }}>
        {t(
          'The advice based on this workout is recalculated, also for your next workout. A weight you set by hand stays.',
          'Het advies op basis van deze training wordt opnieuw berekend, ook voor je volgende training. Een gewicht dat je zelf hebt ingesteld blijft staan.',
        )}
      </p>

      <section className="section edit-times">
        <label className="field">
          <span>Start</span>
          <input
            className="input"
            type="datetime-local"
            value={start ?? toLocalInput(workout.startedAt)}
            onChange={(e) => {
              setStart(e.target.value);
              setDirty(true);
            }}
          />
        </label>
        <label className="field">
          <span>{t('End', 'Einde')}</span>
          <input
            className="input"
            type="datetime-local"
            value={end ?? toLocalInput(workout.finishedAt!)}
            onChange={(e) => {
              setEnd(e.target.value);
              setDirty(true);
            }}
          />
        </label>
      </section>

      {workout.exercises.map((ex) => {
        const list = sets[ex.programExerciseId] ?? [];
        const bodyweight = ex.loadType === 'bodyweight';
        const change = (i: number, patch: Partial<EditSet>) => update(ex, list.map((s, j) => (j === i ? { ...s, ...patch } : s)));
        const last = list.findLast((s) => s.completed);
        const fresh: EditSet = { weight: bodyweight ? 0 : (last?.weight ?? ex.targetWeight), reps: last?.reps ?? ex.repMin, rir: null, completed: true };
        return (
          <section className="section panel stack edit-exercise" key={ex.programExerciseId} aria-label={ex.name} style={{ gap: 10 }}>
            <div>
              <h3>{ex.name}</h3>
              <div className="muted small">
                {ex.sets} × {repRange(ex.repMin, ex.repMax)} {t('reps', 'herhalingen')}
                {ex.weightNote ? `, ${t('weight', 'gewicht')} ${ex.weightNote}` : ''}
              </div>
            </div>
            {list.length === 0 && <p className="faint small" style={{ margin: 0 }}>{t('Not done in this workout.', 'Niet gedaan in deze training.')}</p>}
            {list.map((s, i) => (
              <div className="edit-set" key={i}>
                <span className="set-no">{i + 1}</span>
                {s.completed ? (
                  <>
                    {!bodyweight && (
                      <label>
                        <span>kg</span>
                        <input
                          className="input num"
                          type="number"
                          inputMode="decimal"
                          step="any"
                          min={0}
                          aria-label={t(`Set ${i + 1}: weight in kg`, `Set ${i + 1}: gewicht in kg`)}
                          value={Number.isFinite(s.weight) ? s.weight : ''}
                          onChange={(e) => change(i, { weight: parseFloat(e.target.value) })}
                        />
                      </label>
                    )}
                    <label>
                      <span>{t('reps', 'herh.')}</span>
                      <input
                        className="input num"
                        type="number"
                        inputMode="numeric"
                        min={0}
                        aria-label={t(`Set ${i + 1}: reps`, `Set ${i + 1}: herhalingen`)}
                        value={Number.isFinite(s.reps) ? s.reps : ''}
                        onChange={(e) => change(i, { reps: parseInt(e.target.value, 10) })}
                      />
                    </label>
                    <label>
                      <span>{t('left', 'over')}</span>
                      <select
                        className="select"
                        aria-label={t(`Set ${i + 1}: reps in reserve`, `Set ${i + 1}: herhalingen over`)}
                        value={s.rir === null ? '' : Math.min(s.rir, 4)}
                        onChange={(e) => change(i, { rir: e.target.value === '' ? null : Number(e.target.value) })}
                      >
                        <option value="">–</option>
                        {[0, 1, 2, 3, 4].map((r) => (
                          <option key={r} value={r}>
                            {r === 4 ? '4+' : r}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                ) : (
                  <button className="link-btn small edit-skipped" onClick={() => change(i, fresh)}>
                    {t('Skipped; log it after all', 'Overgeslagen; toch loggen')}
                  </button>
                )}
                <button className="icon-btn" onClick={() => update(ex, list.filter((_, j) => j !== i))} aria-label={t(`Remove set ${i + 1}`, `Set ${i + 1} verwijderen`)}>
                  <IconClose />
                </button>
              </div>
            ))}
            <div className="spread">
              <button className="link-btn small" onClick={() => update(ex, [...list, fresh])} disabled={list.length > 20}>
                {t('Add a set', 'Set toevoegen')}
              </button>
              {list.length > 1 && (
                <button className="link-btn small" onClick={() => update(ex, [])}>
                  {t('Remove all sets', 'Alle sets verwijderen')}
                </button>
              )}
            </div>
          </section>
        );
      })}

      <section className="section stack">
        {formError && <p className="error">{formError}</p>}
        <button className="btn primary big block" onClick={save} disabled={!dirty || !valid || saving}>
          {saving ? t('Saving…', 'Opslaan…') : t('Save changes', 'Wijzigingen opslaan')}
        </button>
      </section>
    </main>
  );
}
