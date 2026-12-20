// The step total of a day: one number per day, a new value replaces the old one. Saved on the device first.
import { useMemo, useState, type FormEvent } from 'react';
import { calculateStepPoints } from '@shared/activityPoints.ts';
import { setSteps } from '../api.ts';
import { dayLabel, points, withPending } from '../activity.ts';
import { t } from '../i18n.ts';
import { toast } from './ui.tsx';

/** The step total of one day of the week; a new value replaces the old one. */
export function StepsForm({ summary, today, onSaved }: { summary: ReturnType<typeof withPending>; today: string; onSaved?: () => void }) {
  const days = useMemo(() => summary.days.map((d) => d.date).filter((d) => d <= today), [summary.days, today]);
  const [date, setDate] = useState(days.includes(today) ? today : days[days.length - 1]);
  const storedDay = summary.steps.find((s) => s.date === date);
  const stored = storedDay?.steps;
  const [value, setValue] = useState('');
  const steps = parseInt(value, 10);
  const valid = Number.isInteger(steps) && steps >= 0 && steps <= 200_000;
  if (!date) return null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    await setSteps(date, steps);
    setValue('');
    toast(t(`Steps saved: ${points(calculateStepPoints(steps))} points`, `Stappen opgeslagen: ${points(calculateStepPoints(steps))} punten`));
    onSaved?.();
  };

  return (
    <section className="section stack">
      <div className="spread">
        <h2>{t('Steps', 'Stappen')}</h2>
        <select className="select compact" aria-label={t('Day', 'Dag')} value={date} onChange={(e) => setDate(e.target.value)}>
          {days.map((d) => (
            <option key={d} value={d}>
              {d === today ? t('Today', 'Vandaag') : dayLabel(d, { weekday: 'long', day: 'numeric' })}
            </option>
          ))}
        </select>
      </div>
      <form className="row" style={{ gap: 8 }} onSubmit={submit}>
        <input
          className="input num"
          type="number"
          inputMode="numeric"
          min={0}
          max={200000}
          step={1}
          placeholder={stored !== undefined ? points(stored) : t('Steps that day', 'Stappen die dag')}
          aria-label={t('Step total for the day', 'Stappentotaal van de dag')}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          style={{ flex: 1 }}
        />
        <button className="btn primary" disabled={!valid}>
          {t('Save steps', 'Stappen opslaan')}
        </button>
      </form>
      <p className="faint small" style={{ margin: 0 }}>
        {valid ? `${points(calculateStepPoints(steps))} ${t('points', 'punten')}. ` : ''}
        {t("Don't log walking minutes for steps already counted here.", 'Log geen wandelminuten voor stappen die hier al meetellen.')}
        {storedDay?.source === 'home_assistant' &&
          t(
            ' This day comes from Home Assistant; a total you enter wins, and 0 gives the day back.',
            ' Deze dag komt uit Home Assistant; een totaal dat je invult wint, en 0 geeft de dag terug.',
          )}
      </p>
    </section>
  );
}
