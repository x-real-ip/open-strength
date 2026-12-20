// Log or edit an activity, one-handed: pick an activity (search, recent first, grouped by category), tap a
// duration, see the points before saving. Saved on the device first; the queue sends it.
import { useMemo, useState } from 'react';
import type { ActivityType } from '@shared/types.ts';
import { ACTIVITY_CATEGORIES, addDays, calculateActivityPoints, estimateKcal, localDate } from '@shared/activityPoints.ts';
import { editActivity, logActivity, removeActivity } from '../api.ts';
import { categoryName, points, type ShownEntry } from '../activity.ts';
import { decimal, t } from '../i18n.ts';
import { Sheet, toast } from './ui.tsx';

const QUICK_MINUTES = [15, 30, 45, 60];

/** The next gym workout, offered at the top of the picker: a workout counts by itself once it is finished. */
export interface GymStart {
  /** The workout's name, e.g. "Full body A". */
  name: string;
  /** "Workout 3 of 12" or "In progress". */
  sub: string;
  onStart: () => void;
}

export function ActivitySheet({
  open,
  onClose,
  types,
  bodyWeightKg,
  entry,
  onSaved,
  gym,
}: {
  open: boolean;
  onClose: () => void;
  types: ActivityType[];
  bodyWeightKg: number | null;
  /** The entry to edit; none to log a new one. */
  entry: ShownEntry | null;
  onSaved: () => void;
  gym?: GymStart | null;
}) {
  if (!open) return null;
  return (
    <Sheet open onClose={onClose} label={entry ? t('Edit activity', 'Activiteit bewerken') : t('Log activity', 'Activiteit loggen')}>
      <ActivityForm types={types} bodyWeightKg={bodyWeightKg} entry={entry} onDone={onSaved} gym={gym ?? null} />
    </Sheet>
  );
}

function ActivityForm({
  types,
  bodyWeightKg,
  entry,
  onDone,
  gym,
}: {
  types: ActivityType[];
  bodyWeightKg: number | null;
  entry: ShownEntry | null;
  onDone: () => void;
  gym: GymStart | null;
}) {
  const today = localDate();
  const [typeId, setTypeId] = useState<number | null>(entry?.activityTypeId ?? null);
  const [picking, setPicking] = useState(!entry);
  const [minutes, setMinutes] = useState(entry ? String(entry.durationMin) : '');
  const [date, setDate] = useState(entry?.performedOn ?? today);
  const [note, setNote] = useState(entry?.note ?? '');
  const [busy, setBusy] = useState(false);

  // An entry may use a type that was switched off since; it still shows by name.
  const type = types.find((ty) => ty.id === typeId) ?? null;
  const met = type && type.id !== entry?.activityTypeId ? type.met : (entry?.metSnapshot ?? type?.met ?? 0);
  const mins = parseInt(minutes, 10);
  const valid = typeId !== null && Number.isInteger(mins) && mins > 0 && mins <= 1440 && !!date && date <= today;
  const preview = valid ? calculateActivityPoints(met, mins) : null;
  const kcal = valid ? estimateKcal(met, mins, bodyWeightKg) : null;

  if (picking) {
    return (
      <ActivityPicker
        types={types}
        onPick={(id) => {
          setTypeId(id);
          setPicking(false);
        }}
        onCancel={entry || typeId ? () => setPicking(false) : undefined}
        gym={entry ? null : gym}
      />
    );
  }

  const save = async () => {
    if (!valid) return;
    setBusy(true);
    const body = { activityTypeId: typeId!, performedOn: date, durationMin: mins, note: note.trim() };
    if (!entry) await logActivity(body);
    else await editActivity(entry.pending && entry.clientId ? { clientId: entry.clientId } : { id: entry.id }, body);
    toast(t(`Saved: ${points(preview!)} points`, `Opgeslagen: ${points(preview!)} punten`));
    onDone();
  };

  const remove = async () => {
    if (!entry || !confirm(t(`Remove ${entry.name}?`, `${entry.name} verwijderen?`))) return;
    await removeActivity(entry.pending && entry.clientId ? { clientId: entry.clientId } : { id: entry.id });
    toast(t('Removed', 'Verwijderd'));
    onDone();
  };

  return (
    <div className="stack">
      <h2>{entry ? t('Edit activity', 'Activiteit bewerken') : t('Log activity', 'Activiteit loggen')}</h2>

      <button type="button" className="list-row picked" onClick={() => setPicking(true)}>
        <div className="grow">
          <div className="title">{type?.name ?? entry?.name}</div>
          <div className="sub">
            {categoryName(type?.category ?? entry!.category)} · {decimal(met.toFixed(1))} MET
          </div>
        </div>
        <span className="link-btn small">{t('Change', 'Wijzig')}</span>
      </button>

      {entry?.source === 'workout' && (
        <p className="faint small" style={{ margin: 0 }}>
          {t(
            'Logged from your gym workout, with its duration. Forgot to finish it in time? Set the real minutes here.',
            'Gelogd vanuit je training, met de duur ervan. Vergeten op tijd af te ronden? Vul hier de echte minuten in.',
          )}
        </p>
      )}

      <div className="field">
        <span>{t('Minutes', 'Minuten')}</span>
        <div className="row" style={{ gap: 6 }}>
          {QUICK_MINUTES.map((m) => (
            <button key={m} type="button" className="toggle quick" aria-pressed={mins === m} onClick={() => setMinutes(String(m))}>
              {m}
            </button>
          ))}
          <input
            className="input num"
            type="number"
            inputMode="numeric"
            min={1}
            max={1440}
            step={1}
            aria-label={t('Minutes', 'Minuten')}
            placeholder={t('other', 'anders')}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            style={{ flex: 1, minWidth: 70 }}
          />
        </div>
      </div>

      <div className="field">
        <span>{t('Date', 'Datum')}</span>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="toggle quick" aria-pressed={date === today} onClick={() => setDate(today)}>
            {t('Today', 'Vandaag')}
          </button>
          <button type="button" className="toggle quick" aria-pressed={date === addDays(today, -1)} onClick={() => setDate(addDays(today, -1))}>
            {t('Yesterday', 'Gisteren')}
          </button>
          <input className="input" type="date" max={today} aria-label={t('Date', 'Datum')} value={date} onChange={(e) => setDate(e.target.value)} style={{ flex: 1 }} />
        </div>
      </div>

      <label className="field">
        <span>{t('Note (optional)', 'Notitie (optioneel)')}</span>
        <input className="input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>

      <div className="act-preview" aria-live="polite">
        {preview !== null ? (
          <>
            <span className="num value">{points(preview)}</span> {t('points', 'punten')}
            {kcal !== null && (
              <span className="faint small">
                {' '}
                · ≈ {points(kcal)} kcal <span className="faint">({t('estimate, gross', 'schatting, bruto')})</span>
              </span>
            )}
          </>
        ) : (
          <span className="faint small">{t('Pick the minutes to see the points', 'Kies de minuten om de punten te zien')}</span>
        )}
      </div>

      <button className="btn primary big block" disabled={!valid || busy} onClick={() => void save()}>
        {entry ? t('Save changes', 'Wijzigingen opslaan') : t('Save activity', 'Activiteit opslaan')}
      </button>
      {entry && (
        <button className="btn danger block" onClick={() => void remove()}>
          {t('Remove', 'Verwijderen')}
        </button>
      )}
    </div>
  );
}

/** Searchable list: recently used first, then every category in a fixed order. */
export function ActivityPicker({
  types,
  onPick,
  onCancel,
  gym,
}: {
  types: ActivityType[];
  onPick: (id: number) => void;
  onCancel?: () => void;
  gym?: GymStart | null;
}) {
  const [query, setQuery] = useState('');
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = types.filter((ty) => !q || ty.name.toLowerCase().includes(q) || categoryName(ty.category).toLowerCase().includes(q) || ty.compendiumCode === q);
    const recent = q
      ? []
      : match
          .filter((ty) => ty.lastUsedOn)
          .sort((a, b) => b.lastUsedOn!.localeCompare(a.lastUsedOn!))
          .slice(0, 4);
    const out: { label: string; items: ActivityType[] }[] = [];
    if (recent.length) out.push({ label: t('Recently used', 'Recent gebruikt'), items: recent });
    for (const c of ACTIVITY_CATEGORIES) {
      const items = match.filter((ty) => ty.category === c);
      if (items.length) out.push({ label: categoryName(c), items });
    }
    return out;
  }, [types, query]);

  return (
    <div className="stack">
      <div className="spread">
        <h2>{t('Pick an activity', 'Kies een activiteit')}</h2>
        {onCancel && (
          <button className="link-btn small" onClick={onCancel}>
            {t('Back', 'Terug')}
          </button>
        )}
      </div>
      <input
        className="input"
        type="search"
        placeholder={t('Search, e.g. cycling', 'Zoek, bijv. fietsen')}
        aria-label={t('Search activities', 'Zoek activiteiten')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {gym && !query.trim() && (
        <div className="list">
          <button type="button" className="list-row" onClick={gym.onStart}>
            <div className="grow">
              <div className="title">{t('Start gym workout', 'Gymtraining starten')}</div>
              <div className="sub">
                {gym.name} · {gym.sub}
              </div>
            </div>
            <span className="link-btn small">{t('Start', 'Start')}</span>
          </button>
        </div>
      )}
      {groups.length === 0 && <p className="faint small">{t('Nothing found. Add your own activity in Profile.', 'Niets gevonden. Voeg een eigen activiteit toe bij Profiel.')}</p>}
      {groups.map((g) => (
        <div key={g.label} className="stack" style={{ gap: 6 }}>
          <div className="faint small group-label">{g.label}</div>
          <div className="list">
            {g.items.map((ty) => (
              <button key={ty.id} type="button" className="list-row" onClick={() => onPick(ty.id)}>
                <div className="grow">
                  <div className="title">{ty.name}</div>
                </div>
                <span className="faint small num">{decimal(ty.met.toFixed(1))} MET</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
