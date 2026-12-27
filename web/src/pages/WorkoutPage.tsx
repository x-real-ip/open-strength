import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import type { LoggedSet, Workout, WorkoutExercise } from '@shared/types.ts';
import { api, dropQueuedSet, flushQueue, pendingCount, pendingFor, queueSet } from '../api.ts';
import { ExerciseGuide } from '../components/ExerciseGuide.tsx';
import { ReorderSheet } from '../components/ReorderSheet.tsx';
import { SwapSheet } from '../components/SwapSheet.tsx';
import { IconCheck, IconClose, IconSwap } from '../components/Icons.tsx';
import { useExercises } from '../exercises.ts';
import { loadRest, primeAudio, RestTimer, saveRest, type RestState } from '../components/RestTimer.tsx';
import { DecisionTag, ErrorState, Loading, Sheet, toast } from '../components/ui.tsx';
import { clock, kg, relativeDay, repRange, rest as restLabel, supersetLabels } from '../format.ts';
import { t } from '../i18n.ts';
import { useRestNotification } from '../notifications.ts';
import { addStep } from '../workoutMath.ts';

type SetsByExercise = Record<number, LoggedSet[]>;

interface Draft {
  weight: number;
  reps: number;
  rir: number | null;
}

function mergeLogged(w: Workout): SetsByExercise {
  const map: SetsByExercise = {};
  for (const ex of w.exercises) map[ex.programExerciseId] = [...ex.logged];
  // Sets that were logged on this device but not yet confirmed by the server win.
  for (const p of pendingFor(w.id)) {
    const list = (map[p.programExerciseId] ??= []);
    const i = list.findIndex((s) => s.setIndex === p.setIndex);
    const s: LoggedSet = { setIndex: p.setIndex, weight: p.weight, reps: p.reps, rir: p.rir, completed: p.completed };
    if (i >= 0) list[i] = s;
    else list.push(s);
  }
  for (const k of Object.keys(map)) map[Number(k)].sort((a, b) => a.setIndex - b.setIndex);
  return map;
}

function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    const request = () =>
      navigator.wakeLock
        .request('screen')
        .then((l) => (lock = l))
        .catch(() => {});
    void request();
    const onVisible = () => document.visibilityState === 'visible' && void request();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      void lock?.release();
    };
  }, [active]);
}

export default function WorkoutPage() {
  const { id } = useParams();
  const workoutId = Number(id);
  const navigate = useNavigate();
  const [workout, setWorkout] = useState<Workout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [logged, setLogged] = useState<SetsByExercise>({});
  const [current, setCurrent] = useState(0);
  const [editing, setEditing] = useState<number | null>(null);
  const [draft, setDraft] = useState<Draft>({ weight: 0, reps: 0, rir: null });
  const [rest, setRest] = useState<RestState | null>(loadRest());
  const [now, setNow] = useState(Date.now());
  const [unsynced, setUnsynced] = useState(pendingCount());
  const [finishing, setFinishing] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [orderOpen, setOrderOpen] = useState(false);
  const library = useExercises();
  const stripRef = useRef<HTMLDivElement>(null);

  // Keeps the name from before the rename to Open Strength, so data already on devices survives.
  const posKey = `overload.workout.${workoutId}.current`;

  const load = useCallback(async () => {
    try {
      const { workout: w } = await api.workout(workoutId);
      if (w.status === 'completed') {
        navigate(`/workout/${w.id}/summary`, { replace: true });
        return;
      }
      setWorkout(w);
      const merged = mergeLogged(w);
      setLogged(merged);
      const saved = Number(localStorage.getItem(posKey));
      const firstOpen = w.exercises.findIndex((e) => (merged[e.programExerciseId]?.length ?? 0) < e.sets);
      setCurrent(Number.isFinite(saved) && saved > 0 && saved < w.exercises.length ? saved : Math.max(0, firstOpen));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [workoutId, navigate, posKey]);

  useEffect(() => {
    void load();
  }, [load]);

  useWakeLock(Boolean(workout));

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    const onQueue = (e: Event) => setUnsynced((e as CustomEvent<number>).detail);
    window.addEventListener('open-strength:queue', onQueue);
    return () => {
      window.clearInterval(t);
      window.removeEventListener('open-strength:queue', onQueue);
    };
  }, []);

  const ex: WorkoutExercise | undefined = workout?.exercises[current];
  const sets = ex ? logged[ex.programExerciseId] ?? [] : [];
  const totalSets = Math.max(ex?.sets ?? 0, sets.length);
  const activeIndex = editing ?? (sets.length < (ex?.sets ?? 0) ? sets.length : null);

  // Prefill the editor: an edited set keeps its values; a new set uses the last weight
  // used this session (or the recommended weight) and the rep target for that set.
  useEffect(() => {
    if (!ex || activeIndex === null) return;
    const existing = sets.find((s) => s.setIndex === activeIndex);
    // A skipped set opens like a new one, so it can still be logged.
    if (existing?.completed) {
      setDraft({ weight: existing.weight, reps: existing.reps, rir: existing.rir });
      return;
    }
    const lastWeight = sets.findLast((s) => s.completed)?.weight ?? ex.targetWeight;
    const reps = ex.repTargets[activeIndex] ?? ex.repTargets[ex.repTargets.length - 1] ?? ex.repMin;
    setDraft({ weight: lastWeight, reps, rir: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ex?.programExerciseId, activeIndex, sets.length]);

  const loaded = workout !== null;
  useEffect(() => {
    // Not before the workout is there: that would overwrite the exercise you were at with the first one.
    if (!loaded) return;
    localStorage.setItem(posKey, String(current));
    const el = stripRef.current?.children[current] as HTMLElement | undefined;
    el?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [current, posKey, loaded]);

  const ssLabels = useMemo(() => (workout ? supersetLabels(workout.exercises) : []), [workout]);

  const doneCount = useMemo(
    () => workout?.exercises.filter((e) => (logged[e.programExerciseId]?.length ?? 0) >= e.sets).length ?? 0,
    [workout, logged],
  );

  // In the background during a rest: the server pushes a notification when the rest is over.
  useRestNotification(rest?.endsAt ?? null, workout?.exercises[current]?.name);

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!workout || !ex) return <Loading />;

  const updateRest = (r: RestState | null) => {
    setRest(r);
    saveRest(r);
  };

  /** Indices of the exercises in the same superset as `i`; just [i] for straight sets. */
  const groupOf = (i: number): number[] => {
    const label = workout.exercises[i].superset;
    if (!label) return [i];
    return workout.exercises.flatMap((e, j) => (e.superset === label ? [j] : []));
  };

  /** Log a set, or mark it as skipped (`completed: false`): that moves on the same way, without a rest. */
  const commitSet = (index: number, values: Draft, { extra = false, skip = false } = {}) => {
    primeAudio();
    const s: LoggedSet = { setIndex: index, weight: values.weight, reps: values.reps, rir: values.rir, completed: !skip };
    const isCorrection = sets.some((x) => x.setIndex === index);
    const list = [...sets.filter((x) => x.setIndex !== index), s].sort((a, b) => a.setIndex - b.setIndex);
    const next = { ...logged, [ex.programExerciseId]: list };
    setLogged(next);
    setEditing(null);
    void queueSet({ workoutId, programExerciseId: ex.programExerciseId, ...s });

    if (isCorrection) return; // corrections don't restart the timer
    const count = (i: number) => next[workout.exercises[i].programExerciseId]?.length ?? 0;
    const open = (i: number) => count(i) < workout.exercises[i].sets;
    const startRest = () => !skip && updateRest({ endsAt: Date.now() + ex.restSeconds * 1000, duration: ex.restSeconds });

    const group = groupOf(current);
    if (group.length > 1 && !extra) {
      // Superset: go straight to a partner that hasn't done this round yet, without rest.
      const round = list.length;
      const behind = group.filter((i) => i !== current && count(i) < round && open(i));
      const partner = behind.find((i) => i > current) ?? behind[0];
      if (partner !== undefined) {
        if (!skip) updateRest(null);
        setCurrent(partner);
        toast(`Superset: ${workout.exercises[partner].name}`);
        return;
      }
      // End of the round: rest, then the first exercise of the superset with sets left,
      // or the next open exercise once the superset is done.
      const inGroup = group.find(open);
      const target = inGroup ?? workout.exercises.findIndex((_, i) => !group.includes(i) && open(i));
      if (target === -1) {
        toast(t('All exercises done. Finish when you are ready.', 'Alle oefeningen gedaan. Rond af als je klaar bent.'));
        return;
      }
      startRest();
      if (target !== current) setCurrent(target);
      const name = workout.exercises[target].name;
      toast(inGroup !== undefined ? t(`Round done. Now: ${name}`, `Ronde klaar. Nu: ${name}`) : t(`Now: ${name}`, `Nu: ${name}`));
      return;
    }

    const exerciseDone = list.length >= ex.sets && !extra;
    const nextOpen = workout.exercises.findIndex((e, i) => i !== current && (next[e.programExerciseId]?.length ?? 0) < e.sets);
    if (!(exerciseDone && nextOpen === -1)) startRest();
    if (exerciseDone && nextOpen !== -1) {
      setCurrent(nextOpen);
      toast(t(`Now: ${workout.exercises[nextOpen].name}`, `Nu: ${workout.exercises[nextOpen].name}`));
    } else if (exerciseDone) {
      toast(t('All exercises done. Finish when you are ready.', 'Alle oefeningen gedaan. Rond af als je klaar bent.'));
    }
  };

  const removeLastSet = async () => {
    const last = sets[sets.length - 1];
    if (!last) return;
    const peId = ex.programExerciseId;
    const queued = pendingFor(workoutId).find((p) => p.programExerciseId === peId && p.setIndex === last.setIndex);
    setLogged({ ...logged, [peId]: sets.slice(0, -1) });
    setEditing(null);
    dropQueuedSet(workoutId, peId, last.setIndex);
    try {
      await flushQueue(); // the set itself may be on its way: let it arrive before it is removed
      await api.deleteSet(workoutId, ex.programExerciseId, last.setIndex);
    } catch {
      // It is still on the server and would count when you finish, so it comes back on the screen too.
      setLogged((l) => {
        const list = l[peId] ?? [];
        return list.some((s) => s.setIndex === last.setIndex) ? l : { ...l, [peId]: [...list, last].sort((a, b) => a.setIndex - b.setIndex) };
      });
      if (queued && !pendingFor(workoutId).some((p) => p.programExerciseId === peId && p.setIndex === last.setIndex)) void queueSet(queued);
      toast(t('The set could not be removed. Check your connection and try again.', 'De set kon niet worden verwijderd. Controleer je verbinding en probeer het opnieuw.'));
    }
  };

  const finish = async () => {
    const missing = workout.exercises.reduce((a, e) => a + Math.max(0, e.sets - (logged[e.programExerciseId]?.length ?? 0)), 0);
    const unlogged = t(
      `${missing} planned set${missing === 1 ? ' is' : 's are'} not logged. Finish anyway?`,
      `${missing} geplande set${missing === 1 ? ' is' : 's zijn'} niet gelogd. Toch afronden?`,
    );
    if (missing > 0 && !confirm(unlogged)) return;
    setFinishing(true);
    await flushQueue();
    if (pendingFor(workoutId).length > 0) {
      setFinishing(false);
      toast(t('Not all sets are saved yet. Check your connection and try again.', 'Nog niet alle sets zijn opgeslagen. Controleer je verbinding en probeer het opnieuw.'));
      return;
    }
    try {
      await api.finishWorkout(workoutId);
      updateRest(null);
      localStorage.removeItem(posKey);
      navigate(`/workout/${workoutId}/summary`, { replace: true });
    } catch (e) {
      toast((e as Error).message);
      setFinishing(false);
    }
  };

  const reorder = async (order: number[], program: boolean) => {
    const { workout: next } = await api.reorderWorkout(workoutId, order, program);
    setWorkout(next);
    setEditing(null);
    // Stay on an exercise you are doing; otherwise go to the first one in the new order that still has sets to do.
    const open = next.exercises.findIndex((e) => (logged[e.programExerciseId]?.length ?? 0) < e.sets);
    const same = next.exercises.findIndex((e) => e.programExerciseId === ex.programExerciseId);
    setCurrent(sets.length > 0 || open === -1 ? Math.max(0, same) : open);
  };

  const discard = async () => {
    if (!confirm(t('Discard this workout and all logged sets?', 'Deze training en alle gelogde sets weggooien?'))) return;
    try {
      await api.discardWorkout(workoutId);
    } catch (e) {
      toast((e as Error).message);
      return;
    }
    // Only now: when discarding fails, the sets not sent yet must still be there.
    for (const p of pendingFor(workoutId)) dropQueuedSet(workoutId, p.programExerciseId, p.setIndex);
    updateRest(null);
    localStorage.removeItem(posKey);
    navigate('/', { replace: true });
  };

  const elapsed = (now - new Date(workout.startedAt).getTime()) / 1000;
  const step = ex.increment;
  const bodyweight = ex.loadType === 'bodyweight';
  // The next exercise that still has sets to do (skips superset partners that are already done).
  const nextTarget = workout.exercises.findIndex((e, i) => i > current && (logged[e.programExerciseId]?.length ?? 0) < e.sets);
  const showNext = sets.length >= ex.sets && editing === null && nextTarget !== -1;

  return (
    <main className="page no-nav">
      <div className="wk-top">
        <div className="bar">
          <button className="icon-btn" onClick={() => navigate('/fitness')} aria-label={t('Leave workout (progress is kept)', 'Training verlaten (voortgang blijft bewaard)')}>
            <IconClose />
          </button>
          <div className="title">
            <strong>{workout.dayName}</strong>
            <span className="small muted">
              {clock(elapsed)}, {t(`${doneCount} of ${workout.exercises.length} done`, `${doneCount} van ${workout.exercises.length} klaar`)}
              {unsynced > 0 && <span className="sync-badge">, {t(`${unsynced} not synced`, `${unsynced} niet gesynchroniseerd`)}</span>}
            </span>
          </div>
          <button className="btn primary" onClick={finish} disabled={finishing} style={{ minHeight: 44 }}>
            {finishing ? t('Saving…', 'Opslaan…') : t('Finish', 'Afronden')}
          </button>
        </div>
        <div className="strip" ref={stripRef} role="tablist" aria-label={t('Exercises', 'Oefeningen')}>
          {workout.exercises.map((e, i) => {
            const n = logged[e.programExerciseId]?.length ?? 0;
            const done = n >= e.sets;
            return (
              <button
                key={e.programExerciseId}
                role="tab"
                aria-current={i === current}
                aria-selected={i === current}
                className={done ? 'done' : ''}
                onClick={() => {
                  setEditing(null);
                  setCurrent(i);
                }}
              >
                <span className="pip">{done ? '✓' : `${n}/${e.sets}`}</span>
                <span className="lbl">
                  {ssLabels[i] ? `${ssLabels[i]} ` : ''}
                  {e.name}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <section className="ex-head" style={{ marginTop: 8 }}>
        <div className="spread" style={{ alignItems: 'flex-start' }}>
          <h2>
            {ssLabels[current] && <span className="ss">{ssLabels[current]}</span>}
            {ex.name}
          </h2>
          {sets.length === 0 && (
            <button className="icon-btn" onClick={() => setSwapOpen(true)} aria-label={t('Swap exercise', 'Oefening wisselen')}>
              <IconSwap />
            </button>
          )}
        </div>
        <div className="presc">
          <span>
            <b>{ex.sets}</b> {t('sets of', 'sets van')} <b>{repRange(ex.repMin, ex.repMax)}</b> {t('reps', 'herhalingen')}
          </span>
          <span>
            {bodyweight ? (
              <b>{t('Bodyweight', 'Lichaamsgewicht')}</b>
            ) : (
              <>
                <b>{kg(ex.targetWeight)} kg</b>
                {ex.weightNote ? ` ${ex.weightNote}` : ''}
              </>
            )}
          </span>
          <span>
            {t('Rest', 'Rust')} {restLabel(ex.restSeconds)}
            {ex.superset ? t(' after the round', ' na de ronde') : ''}
          </span>
        </div>
        <div className="row" style={{ gap: 16, marginTop: 6 }}>
          {library?.get(ex.exerciseId)?.steps.length ? (
            <button className="link-btn small" onClick={() => setGuideOpen(true)}>
              {t('How do you do this?', 'Hoe doe je dit?')}
            </button>
          ) : null}
          <button className="link-btn small" onClick={() => setOrderOpen(true)}>
            {t('Change order', 'Volgorde wijzigen')}
          </button>
        </div>
        {ex.superset && (
          <p className="ss-note">
            {t('Superset with', 'Superset met')}{' '}
            {groupOf(current)
              .filter((i) => i !== current)
              .map((i) => workout.exercises[i].name)
              .join(t(' and ', ' en '))}
            {t(': one set of each, then rest.', ': één set van elk, dan rust.')}
          </p>
        )}
        <details className="advice">
          <summary className="spread" style={{ listStyle: 'none', cursor: 'pointer' }}>
            <DecisionTag decision={ex.decision} />
            <span className="faint small">{t('Why this target?', 'Waarom dit doel?')}</span>
          </summary>
          <p>{ex.reason}</p>
          {ex.notes && <p>{t('Tip', 'Tip')}: {ex.notes}</p>}
        </details>
        {ex.previous && (
          <div className="prev">
            {t('Last time', 'Vorige keer')} ({relativeDay(ex.previous.date).toLowerCase()}):{' '}
            <b>{ex.previous.sets.map((s) => (bodyweight ? `${s.reps}` : `${kg(s.weight)}×${s.reps}`)).join(', ')}</b>
          </div>
        )}
      </section>

      <section className="sets" aria-label="Sets">
        {Array.from({ length: totalSets + (activeIndex !== null && activeIndex >= totalSets ? 1 : 0) }, (_, i) => {
          const s = sets.find((x) => x.setIndex === i);
          if (i === activeIndex) {
            return (
              <div className="set-active" key={i}>
                <div className="spread">
                  <span className="set-no" style={{ color: 'var(--chalk)' }}>
                    Set {i + 1}
                  </span>
                  <span className="small muted">
                    {t('Target', 'Doel')} {bodyweight ? '' : `${kg(ex.targetWeight)} kg × `}
                    {ex.repTargets[i] ?? ex.repMin}
                  </span>
                </div>
                <div className="steppers" style={bodyweight ? { gridTemplateColumns: '1fr' } : undefined}>
                  {!bodyweight && (
                    <div className="stepper">
                      <div className="cap">kg{ex.weightNote ? `, ${ex.weightNote}` : ''}</div>
                      <div className="ctrl">
                        <button type="button" aria-label={t('Less weight', 'Minder gewicht')} onClick={() => setDraft((d) => ({ ...d, weight: addStep(d.weight, step, -1) }))}>
                          −
                        </button>
                        <input
                          type="number"
                          inputMode="decimal"
                          step="any"
                          aria-label={t('Weight in kg', 'Gewicht in kg')}
                          value={Number.isFinite(draft.weight) ? draft.weight : ''}
                          onChange={(e) => setDraft((d) => ({ ...d, weight: parseFloat(e.target.value) }))}
                          onFocus={(e) => e.target.select()}
                        />
                        <button type="button" aria-label={t('More weight', 'Meer gewicht')} onClick={() => setDraft((d) => ({ ...d, weight: addStep(d.weight, step, 1) }))}>
                          +
                        </button>
                      </div>
                    </div>
                  )}
                  <div className="stepper">
                    <div className="cap">{t('reps', 'herhalingen')}</div>
                    <div className="ctrl">
                      <button type="button" aria-label={t('Fewer reps', 'Minder herhalingen')} onClick={() => setDraft((d) => ({ ...d, reps: Math.max(0, d.reps - 1) }))}>
                        −
                      </button>
                      <input
                        type="number"
                        inputMode="numeric"
                        aria-label={t('Reps', 'Herhalingen')}
                        value={Number.isFinite(draft.reps) ? draft.reps : ''}
                        onChange={(e) => setDraft((d) => ({ ...d, reps: parseInt(e.target.value, 10) }))}
                        onFocus={(e) => e.target.select()}
                      />
                      <button type="button" aria-label={t('More reps', 'Meer herhalingen')} onClick={() => setDraft((d) => ({ ...d, reps: d.reps + 1 }))}>
                        +
                      </button>
                    </div>
                  </div>
                </div>
                <div className="rir" role="group" aria-label={t('Reps in reserve (optional)', 'Herhalingen over (optioneel)')}>
                  <span>{t('In reserve', 'Nog over')}</span>
                  {[0, 1, 2, 3, 4].map((r) => (
                    <button key={r} type="button" aria-pressed={draft.rir === r} onClick={() => setDraft((d) => ({ ...d, rir: d.rir === r ? null : r }))}>
                      {r === 4 ? '4+' : r}
                    </button>
                  ))}
                </div>
                <button
                  className="log-btn"
                  disabled={!Number.isFinite(draft.weight) || !Number.isFinite(draft.reps)}
                  onClick={() => commitSet(i, { ...draft, weight: bodyweight ? 0 : draft.weight }, { extra: i >= ex.sets })}
                >
                  <IconCheck size={26} />
                  {s?.completed ? t('Update set', 'Set bijwerken') : `${t('Log', 'Log')} ${bodyweight ? '' : `${kg(draft.weight)} kg × `}${draft.reps}`}
                </button>
                {(editing !== null || i < ex.sets) && (
                  <div className="set-tools">
                    {i < ex.sets && (!s || s.completed) ? (
                      <button className="link-btn small" onClick={() => commitSet(i, { weight: bodyweight ? 0 : ex.targetWeight, reps: 0, rir: null }, { skip: true })}>
                        {t('Skip set', 'Set overslaan')}
                      </button>
                    ) : (
                      <span />
                    )}
                    {editing !== null && (
                      <button className="link-btn small" onClick={() => setEditing(null)}>
                        {t('Cancel', 'Annuleren')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          }
          if (s && !s.completed) {
            return (
              <button className="set-done skipped" key={i} onClick={() => setEditing(i)} aria-label={t(`Set ${i + 1} skipped, tap to log it after all`, `Set ${i + 1} overgeslagen, tik om toch te loggen`)}>
                <span className="set-no">{i + 1}</span>
                <span className="result">{t('Skipped', 'Overgeslagen')}</span>
                <span className="small muted">{t('Log it', 'Toch loggen')}</span>
              </button>
            );
          }
          if (s) {
            return (
              <button className="set-done" key={i} onClick={() => setEditing(i)} aria-label={t(`Set ${i + 1}, tap to change`, `Set ${i + 1}, tik om te wijzigen`)}>
                <span className="set-no">{i + 1}</span>
                <span className="result">
                  {bodyweight ? (
                    <>
                      {s.reps} <small>{t('reps', 'herh.')}</small>
                    </>
                  ) : (
                    <>
                      {kg(s.weight)} <small>kg ×</small> {s.reps}
                    </>
                  )}
                </span>
                <span className="small muted">{s.rir !== null ? `${s.rir === 4 ? '4+' : s.rir} ${t('left', 'over')}` : ''}</span>
              </button>
            );
          }
          return (
            <div className="set-later" key={i}>
              <span className="set-no">{i + 1}</span>
              <span className="result">
                {bodyweight ? '' : `${kg(sets.findLast((x) => x.completed)?.weight ?? ex.targetWeight)} `}
                <small>{bodyweight ? '' : 'kg × '}</small>
                {ex.repTargets[i] ?? ex.repMin}
                {bodyweight && <small> {t('reps', 'herh.')}</small>}
              </span>
              <span />
            </div>
          );
        })}
        <div className="set-tools">
          {sets.length >= ex.sets && editing === null ? (
            <button className="link-btn small" onClick={() => setEditing(sets.length)}>
              {t('Add an extra set', 'Extra set toevoegen')}
            </button>
          ) : (
            <span />
          )}
          {sets.length > 0 && (
            <button className="link-btn small" onClick={removeLastSet}>
              {t('Remove last set', 'Laatste set verwijderen')}
            </button>
          )}
        </div>
      </section>

      <section className="section">
        <button className="btn danger block" onClick={discard}>
          {t('Discard workout', 'Training weggooien')}
        </button>
      </section>

      {(rest || showNext) && (
        <div className="dock">
          <div className="dock-inner">
            {rest && <RestTimer rest={rest} onChange={updateRest} />}
            {!rest && showNext && (
              <button className="btn primary big block" onClick={() => setCurrent(nextTarget)}>
                {t('Next', 'Volgende')}: {workout.exercises[nextTarget].name}
              </button>
            )}
          </div>
        </div>
      )}

      {library?.get(ex.exerciseId) && (
        <Sheet open={guideOpen} onClose={() => setGuideOpen(false)} label={ex.name}>
          <h2 style={{ marginBottom: 12 }}>{ex.name}</h2>
          <ExerciseGuide exercise={library.get(ex.exerciseId)!} />
        </Sheet>
      )}

      <ReorderSheet
        open={orderOpen}
        onClose={() => setOrderOpen(false)}
        items={workout.exercises.map((e) => ({ id: e.programExerciseId, name: e.name, superset: e.superset }))}
        askProgram
        onSave={reorder}
      />

      <SwapSheet
        open={swapOpen}
        onClose={() => setSwapOpen(false)}
        programExerciseId={ex.programExerciseId}
        current={{ exerciseId: ex.exerciseId, name: ex.name }}
        onSwapped={async () => {
          setSwapOpen(false);
          await load();
        }}
      />
    </main>
  );
}
