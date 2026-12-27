import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { Equipment, Goal, Language, Level, Profile } from '@shared/types.ts';
import { api } from '../api.ts';
import { useInfo, useRefreshInfo, useSetLanguage } from '../App.tsx';
import { ErrorState, Loading, toast, useLoad } from '../components/ui.tsx';
import { relativeDay, versionLabel } from '../format.ts';
import { ACTIVITY_CATEGORIES, CUSTOM_MET_MAX, CUSTOM_MET_MIN, type ActivityCategory } from '@shared/activityPoints.ts';
import type { ActivitySettings, ActivityType } from '@shared/types.ts';
import { categoryName } from '../activity.ts';
import { decimal, getLang, locale, t } from '../i18n.ts';
import { disableNotifications, enableNotifications, notificationsOn, pushSupport } from '../notifications.ts';

const equipmentOptions = (): { id: Equipment; label: string }[] => [
  { id: 'barbell', label: t('Barbell and rack', 'Barbell en rek') },
  { id: 'dumbbell', label: t('Dumbbells', 'Dumbbells') },
  { id: 'bench', label: t('Bench', 'Bank') },
  { id: 'machine', label: t('Machines', 'Machines') },
  { id: 'cable', label: t('Cable station', 'Kabelstation') },
  { id: 'kettlebell', label: t('Kettlebells', 'Kettlebells') },
  { id: 'pullup_bar', label: t('Pull-up bar', 'Optrekstang') },
  { id: 'bands', label: t('Resistance bands', 'Weerstandselastieken') },
];

const presets = (): { label: string; equipment: Equipment[] }[] => [
  { label: t('Full gym', 'Volledige sportschool'), equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'kettlebell', 'pullup_bar'] },
  { label: t('Home with dumbbells', 'Thuis met dumbbells'), equipment: ['dumbbell', 'bench', 'pullup_bar'] },
  { label: t('Bodyweight only', 'Alleen lichaamsgewicht'), equipment: ['pullup_bar'] },
];

const levels = (): { id: Level; label: string }[] => [
  { id: 'beginner', label: t('Beginner', 'Beginner') },
  { id: 'intermediate', label: t('Intermediate', 'Gevorderd') },
  { id: 'advanced', label: t('Advanced', 'Ervaren') },
];

const goals = (): { id: Goal; label: string }[] => [
  { id: 'hypertrophy', label: t('Muscle growth', 'Spiermassa') },
  { id: 'strength', label: t('Strength', 'Kracht') },
  { id: 'conditioning', label: t('Conditioning', 'Conditie') },
  { id: 'fat_loss', label: t('Lose fat', 'Vet verliezen') },
];

const stepLabels = (): { id: keyof Profile['increments']; label: string; needs: Equipment }[] => [
  { id: 'barbell', label: t('Barbell', 'Barbell'), needs: 'barbell' },
  { id: 'dumbbell', label: t('Dumbbell', 'Dumbbell'), needs: 'dumbbell' },
  { id: 'machine', label: t('Machine', 'Machine'), needs: 'machine' },
  { id: 'cable', label: t('Cable', 'Kabel'), needs: 'cable' },
  { id: 'kettlebell', label: t('Kettlebell', 'Kettlebell'), needs: 'kettlebell' },
];

/** Each language is named in itself, so you can find yours whatever the current language is. */
const LANGUAGES: { id: Language; label: string }[] = [
  { id: 'en', label: 'English' },
  { id: 'nl', label: 'Nederlands' },
];

const empty = (): Profile => ({
  name: '',
  age: 30,
  heightCm: 180,
  weightKg: 80,
  level: 'beginner',
  goal: 'hypertrophy',
  trainingDays: 3,
  sessionMinutes: 30,
  supersets: true,
  equipment: ['barbell', 'dumbbell', 'bench', 'machine', 'cable', 'pullup_bar'],
  limitations: '',
  increments: { barbell: 2.5, dumbbell: 2, machine: 5, cable: 2.5, kettlebell: 4 },
  language: getLang(),
});

function NumberField({
  label,
  value,
  onChange,
  step = 1,
  suffix,
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  suffix?: string;
  disabled?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {label}
        {suffix ? ` (${suffix})` : ''}
      </span>
      <input
        className="input num"
        type="number"
        inputMode="decimal"
        step={step}
        disabled={disabled}
        value={Number.isFinite(value) ? value : ''}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

export default function ProfilePage() {
  const info = useInfo();
  const refreshInfo = useRefreshInfo();
  const setLanguage = useSetLanguage();
  const navigate = useNavigate();
  const { data, error, loading, reload } = useLoad(() => Promise.all([api.profile(), api.activeProgram()]));
  const [p, setP] = useState<Profile>(empty);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const saved = data?.[0].profile ?? null;
  const isNew = !saved;

  useEffect(() => {
    if (saved) setP(saved);
  }, [saved]);

  if (loading && !data) return <Loading />;
  if (error) return <ErrorState message={error} onRetry={reload} />;

  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setP((cur) => ({ ...cur, [k]: v }));
  const toggleEq = (id: Equipment) => set('equipment', p.equipment.includes(id) ? p.equipment.filter((e) => e !== id) : [...p.equipment, id]);

  // The language applies right away. An existing profile saves just that field (other edits are not
  // saved by it); a new profile only switches the screen until the form is saved.
  const chooseLanguage = async (language: Language) => {
    if (language === getLang()) return;
    try {
      if (saved) {
        await api.saveProfile({ ...saved, language });
        refreshInfo();
      }
      setLanguage(language);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const save = async () => {
    setSaving(true);
    setFormError(null);
    try {
      await api.saveProfile(p);
      if (!data?.[1].program) {
        const res = await api.generateProgram({});
        toast(res.notice ?? t('Your program is ready', 'Je programma staat klaar'));
        navigate('/program');
        return;
      }
      toast(t('Profile saved', 'Profiel opgeslagen'));
      reload();
    } catch (e) {
      setFormError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <main className="page">
      <div className="page-head">
        <h1>{isNew ? t('Set up your profile', 'Profiel instellen') : t('Profile', 'Profiel')}</h1>
      </div>
      {isNew && (
        <p className="muted" style={{ marginTop: -8 }}>
          {t('A few details so the program fits you. You can change everything later.', 'Een paar gegevens zodat het programma bij je past. Je kunt alles later aanpassen.')}
        </p>
      )}

      <section className="section stack">
        <div className="field">
          <span>{t('Language', 'Taal')}</span>
          <div className="seg">
            {LANGUAGES.map((l) => (
              <button key={l.id} type="button" lang={l.id} aria-pressed={getLang() === l.id} onClick={() => void chooseLanguage(l.id)}>
                {l.label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Movement first: the daily goal works without a strength profile too. */}
      <ActivitySettingsSection />
      <HomeAssistantSection />

      <section className="section stack">
        <h2>{t('About you', 'Over jou')}</h2>
        <label className="field">
          <span>{t('Name', 'Naam')}</span>
          <input className="input" value={p.name} onChange={(e) => set('name', e.target.value)} autoComplete="given-name" />
        </label>
        <div className="grid-3">
          <NumberField label={t('Age', 'Leeftijd')} value={p.age} onChange={(v) => set('age', v)} />
          <NumberField label={t('Height', 'Lengte')} suffix="cm" value={p.heightCm} onChange={(v) => set('heightCm', v)} />
          <NumberField
            label={t('Weight', 'Gewicht')}
            suffix="kg"
            step={0.1}
            value={p.weightKg}
            onChange={(v) => set('weightKg', v)}
            disabled={info.nutrilogLinked && !isNew}
          />
        </div>
        {info.nutrilogLinked && !isNew && (
          <p className="faint small" style={{ margin: 0 }}>
            {t('Your weight comes from Open Nutrilog; change it there.', 'Je gewicht komt uit Open Nutrilog; pas het daar aan.')}
          </p>
        )}
      </section>

      <section className="section stack">
        <h2>{t('Training', 'Training')}</h2>
        <div className="field">
          <span>{t('Experience', 'Ervaring')}</span>
          <div className="seg">
            {levels().map((l) => (
              <button key={l.id} type="button" aria-pressed={p.level === l.id} onClick={() => set('level', l.id)}>
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>{t('Main goal', 'Hoofddoel')}</span>
          <div className="seg" style={{ gridAutoFlow: 'row', gridTemplateColumns: '1fr 1fr' }}>
            {goals().map((g) => (
              <button key={g.id} type="button" aria-pressed={p.goal === g.id} onClick={() => set('goal', g.id)}>
                {g.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>{t('Training days in the rotation', 'Trainingsdagen in de rotatie')}</span>
          <div className="seg">
            {[1, 2, 3, 4, 5, 6].map((d) => (
              <button key={d} type="button" aria-pressed={p.trainingDays === d} onClick={() => set('trainingDays', d)}>
                {d}
              </button>
            ))}
          </div>
          <p className="faint small" style={{ margin: '6px 0 0' }}>
            {t(
              'How many different workouts (A, B, C…) the program rotates through. It is not tied to the week: train as often as you can, the next workout is always the next one in the rotation.',
              'Hoeveel verschillende trainingen (A, B, C…) het programma afwisselt. Het hangt niet aan de week: train zo vaak als het uitkomt, de volgende training is altijd de volgende in de rotatie.',
            )}
          </p>
        </div>
        <div className="field">
          <span>{t('Time per session', 'Tijd per training')}</span>
          <div className="seg">
            {[30, 45, 60, 75, 90].map((m) => (
              <button key={m} type="button" aria-pressed={p.sessionMinutes === m} onClick={() => set('sessionMinutes', m)}>
                {m}m
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <span>Supersets</span>
          <div className="seg" role="group" aria-label="Supersets">
            <button type="button" aria-pressed={p.supersets} onClick={() => set('supersets', true)}>
              {t('On', 'Aan')}
            </button>
            <button type="button" aria-pressed={!p.supersets} onClick={() => set('supersets', false)}>
              {t('Off', 'Uit')}
            </button>
          </div>
          <p className="faint small" style={{ margin: '6px 0 0' }}>
            {p.supersets
              ? t(
                  'Two exercises that do not get in each other’s way are done back to back, then you rest. More work fits in the same time.',
                  'Twee oefeningen die elkaar niet in de weg zitten doe je direct na elkaar, daarna rust je. Zo past er meer werk in dezelfde tijd.',
                )
              : t('You finish all sets of an exercise before the next one.', 'Je maakt alle sets van een oefening af voordat je aan de volgende begint.')}
          </p>
          {saved && saved.supersets !== p.supersets && (
            <p className="small" style={{ margin: '6px 0 0' }}>
              {p.supersets
                ? t(
                    'Saving pairs the exercises of your current program; sets, reps and weights stay. A finished workout then counts as a circuit with supersets.',
                    'Bij opslaan worden de oefeningen van je huidige programma gekoppeld; sets, herhalingen en gewichten blijven. Een afgeronde training telt dan als circuit met supersets.',
                  )
                : t(
                    'Saving splits the supersets in your current program; exercises, sets and weights stay, so workouts take longer. Make a new program to fit your time per session again. A finished workout then counts as straight sets, for fewer points per minute.',
                    'Bij opslaan vervallen de supersets in je huidige programma; oefeningen, sets en gewichten blijven, dus trainingen duren langer. Maak een nieuw programma om weer binnen je tijd per training te passen. Een afgeronde training telt dan als gewone sets, met minder punten per minuut.',
                  )}
            </p>
          )}
        </div>
      </section>

      <section className="section stack">
        <div className="spread">
          <h2>{t('Equipment', 'Apparatuur')}</h2>
          <Link className="link-btn small" to="/exercises">
            {t('See the exercises', 'Bekijk de oefeningen')}
          </Link>
        </div>
        <div className="toggles">
          {presets().map((pr) => (
            <button key={pr.label} type="button" className="link-btn small" onClick={() => set('equipment', pr.equipment)}>
              {pr.label}
            </button>
          ))}
        </div>
        <div className="toggles">
          {equipmentOptions().map((e) => (
            <button key={e.id} type="button" className="toggle" aria-pressed={p.equipment.includes(e.id)} onClick={() => toggleEq(e.id)}>
              {e.label}
            </button>
          ))}
        </div>
        <details className="why">
          <summary>{t('Smallest weight steps (kg)', 'Kleinste gewichtsstappen (kg)')}</summary>
          <p className="faint small">
            {t(
              'The smallest jump you can make per type of equipment. Weight advice is rounded to it.',
              'De kleinste sprong die je per type apparatuur kunt maken. Gewichtsadvies wordt hierop afgerond.',
            )}
          </p>
          <div className="grid-3">
            {stepLabels()
              .filter((s) => p.equipment.includes(s.needs))
              .map((s) => (
                <NumberField key={s.id} label={s.label} step={0.25} value={p.increments[s.id]} onChange={(v) => set('increments', { ...p.increments, [s.id]: v })} />
              ))}
          </div>
        </details>
      </section>

      <section className="section stack">
        <h2>{t('Limitations', 'Beperkingen')}</h2>
        <label className="field">
          <span>{t('Injuries, pain or anything to take into account', 'Blessures, pijn of iets waar rekening mee moet worden gehouden')}</span>
          <textarea
            className="textarea"
            placeholder={t('For example: sensitive lower back, no overhead pressing', 'Bijvoorbeeld: gevoelige onderrug, geen drukken boven het hoofd')}
            value={p.limitations}
            onChange={(e) => set('limitations', e.target.value)}
          />
        </label>
      </section>

      <section className="section stack">
        {formError && <p className="error">{formError}</p>}
        <button className="btn primary big block" onClick={save} disabled={saving}>
          {saving
            ? isNew
              ? t('Making your program…', 'Je programma wordt gemaakt…')
              : t('Saving…', 'Opslaan…')
            : isNew
              ? t('Save and make my program', 'Opslaan en programma maken')
              : t('Save profile', 'Profiel opslaan')}
        </button>
        {saving && isNew && info.aiConfigured && (
          <p className="faint small">{t('The AI is designing your program. This can take up to a minute.', 'De AI ontwerpt je programma. Dit kan tot een minuut duren.')}</p>
        )}
      </section>

      {!isNew && <NutritionSection />}
      {!isNew && <NotificationsSection />}
      {!isNew && <DataSection />}
      <AboutSection />
    </main>
  );
}

/** Rest notifications through Web Push, per device. */
/** The link with Open Nutrilog: its status, its phase, and a gentle note when goal and phase pull different ways. */
/** The daily step total from Home Assistant: URL, a long-lived token and the sensor. The token is never shown. */
function HomeAssistantSection() {
  const { data, setData } = useLoad(() => api.homeAssistant().catch(() => null));
  const [url, setUrl] = useState<string | null>(null);
  const [token, setToken] = useState('');
  const [entity, setEntity] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!data) return null;

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const body: { url?: string; token?: string; stepsEntity?: string } = {};
      if (url !== null) body.url = url.trim();
      if (token.trim()) body.token = token.trim();
      if (entity !== null) body.stepsEntity = entity.trim();
      setData(await api.saveHomeAssistant(body));
      setUrl(null);
      setToken('');
      setEntity(null);
      toast(t('Saved', 'Opgeslagen'));
    });
  const test = () =>
    run(async () => {
      const r = await api.testHomeAssistant();
      toast(t(`${r.name ?? 'Sensor'}: ${r.state} ${r.unit ?? ''}`, `${r.name ?? 'Sensor'}: ${r.state} ${r.unit ?? ''}`));
    });
  const sync = () =>
    run(async () => {
      const r = await api.syncSteps(true);
      setData(await api.homeAssistant());
      toast(t(`Steps read: ${r.updated} day(s) updated`, `Stappen gelezen: ${r.updated} dag(en) bijgewerkt`));
    });
  const unlink = () =>
    run(async () => {
      if (!confirm(t('Unlink Home Assistant? Steps already read stay.', 'Home Assistant ontkoppelen? Al gelezen stappen blijven staan.'))) return;
      setData(await api.unlinkHomeAssistant());
    });
  const dirty = url !== null || token.trim() !== '' || entity !== null;
  const last = data.lastSync;

  return (
    <section className="section stack" id="home-assistant">
      <h2>{t('Steps from Home Assistant', 'Stappen uit Home Assistant')}</h2>
      <p className="faint small" style={{ margin: 0 }}>
        {t(
          "Reads a sensor with the day's steps that starts again at midnight, such as the Companion app's Daily steps sensor, every 15 minutes and when Today opens. A total you enter yourself wins for that day. Nothing is sent to Home Assistant.",
          'Leest elke 15 minuten en als je Vandaag opent een sensor met de stappen van de dag die om middernacht opnieuw begint, zoals de Daily steps-sensor van de Companion-app. Een totaal dat je zelf invult wint voor die dag. Er gaat niets naar Home Assistant.',
        )}
      </p>
      <label className="field">
        <span>URL</span>
        <input className="input" type="url" inputMode="url" placeholder="https://homeassistant.local:8123" value={url ?? data.url} onChange={(e) => setUrl(e.target.value)} />
      </label>
      <label className="field">
        <span>{t('Long-lived access token', 'Langlevend toegangstoken')}</span>
        <input
          className="input"
          type="password"
          autoComplete="off"
          placeholder={data.tokenSet ? t('Saved; type to replace', 'Opgeslagen; typ om te vervangen') : t('Profile → Security in Home Assistant', 'Profiel → Beveiliging in Home Assistant')}
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
      </label>
      <label className="field">
        <span>{t('Steps sensor', 'Stappensensor')}</span>
        <input className="input" placeholder="sensor.phone_daily_steps" value={entity ?? data.stepsEntity} onChange={(e) => setEntity(e.target.value)} />
      </label>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button className="btn primary" disabled={busy || !dirty} onClick={() => void save()}>
          {t('Save', 'Opslaan')}
        </button>
        {data.linked && (
          <>
            <button className="btn" disabled={busy} onClick={() => void test()}>
              {t('Test', 'Testen')}
            </button>
            <button className="btn" disabled={busy} onClick={() => void sync()}>
              {t('Read steps now', 'Stappen nu lezen')}
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => void unlink()}>
              {t('Unlink', 'Ontkoppelen')}
            </button>
          </>
        )}
      </div>
      {last && (
        <p className={`small ${last.ok ? 'faint' : 'error'}`} style={{ margin: 0 }}>
          {last.ok
            ? t(`Last read ${relativeDay(last.at).toLowerCase()} ${shortTime(last.at)}: ${last.updated} day(s) updated.`, `Laatst gelezen ${relativeDay(last.at).toLowerCase()} ${shortTime(last.at)}: ${last.updated} dag(en) bijgewerkt.`)
            : t(`Last read failed: ${last.message}`, `Laatste keer lezen mislukt: ${last.message}`)}
        </p>
      )}
    </section>
  );
}

const shortTime = (iso: string) => new Date(iso).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });

function NutritionSection() {
  const { data } = useLoad(() => api.linkedNutrition().catch(() => null));
  if (!data) return null;
  const p = data.phase;
  const phaseText = p
    ? {
        cut: t(`Losing fat, ${decimal(p.ratePctPerWeek.toFixed(2).replace(/0$/, ''))} % a week`, `Afvallen, ${decimal(p.ratePctPerWeek.toFixed(2).replace(/0$/, ''))} % per week`),
        maintain: t('Maintaining', 'Op gewicht'),
        bulk: t(`Building, ${decimal(p.ratePctPerWeek.toFixed(2).replace(/0$/, ''))} % a week`, `Aankomen, ${decimal(p.ratePctPerWeek.toFixed(2).replace(/0$/, ''))} % per week`),
      }[p.phase]
    : null;
  return (
    <section className="section stack">
      <h2>{t('Nutrition', 'Voeding')}</h2>
      <div className="panel small stack" style={{ gap: 6 }}>
        <div>
          {data.status === 'ok'
            ? t('Nutrition: linked with Open Nutrilog', 'Voeding: gekoppeld met Open Nutrilog')
            : data.status === 'unreachable'
              ? t('Nutrition: Open Nutrilog is not reachable right now', 'Voeding: Open Nutrilog is nu niet bereikbaar')
              : t('Nutrition: not linked', 'Voeding: niet gekoppeld')}
        </div>
        {phaseText && <div className="muted">{phaseText}</div>}
        {data.status !== 'off' && (
          <div className="faint">
            {t(
              'Your weight comes from Open Nutrilog: weigh yourself there and it shows up here. Open Nutrilog reads your workouts, logged activities and strength trend from here.',
              'Je gewicht komt uit Open Nutrilog: weeg je daar en het verschijnt hier. Open Nutrilog leest hier je trainingen, gelogde activiteiten en krachtverloop.',
            )}
          </div>
        )}
      </div>
      {data.clash && <p className="notice small" style={{ margin: 0 }}>{data.clash}</p>}
    </section>
  );
}

/** The movement notifications: an evening reminder when today's goal is not reached, and the goal itself. */
function ActivityNotifications({ settings, save }: { settings: ActivitySettings; save: (update: Partial<ActivitySettings>) => Promise<void> }) {
  return (
    <div className="stack" style={{ gap: 8 }}>
      <h3>{t('Notifications', 'Meldingen')}</h3>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={settings.reminder} onChange={(e) => void save({ reminder: e.target.checked })} />
        <span className="grow">{t("Evening reminder when today's goal is not reached", "Herinnering 's avonds als je dagdoel nog niet gehaald is")}</span>
        <input
          className="input compact"
          type="time"
          aria-label={t('Reminder time', 'Tijd van de herinnering')}
          value={settings.reminderTime}
          disabled={!settings.reminder}
          onChange={(e) => e.target.value && void save({ reminderTime: e.target.value })}
        />
      </label>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={settings.goalPush} onChange={(e) => void save({ goalPush: e.target.checked })} />
        <span className="grow">{t("A notification when you reach today's goal", 'Een melding als je je dagdoel haalt')}</span>
      </label>
      <p className="faint small" style={{ margin: 0 }}>
        {t(
          'They go to the devices with notifications on (see Notifications below). The reminder suggests what you logged last.',
          'Ze gaan naar de apparaten waarop meldingen aanstaan (zie Meldingen hieronder). De herinnering stelt voor wat je het laatst logde.',
        )}
      </p>
    </div>
  );
}

function NotificationsSection() {
  const support = pushSupport();
  const [on, setOn] = useState(notificationsOn());
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    setBusy(true);
    try {
      if (on) {
        await disableNotifications();
        setOn(false);
      } else if (await enableNotifications()) {
        setOn(true);
        toast(t('Notifications are on', 'Meldingen staan aan'));
      } else {
        toast(t('Notifications are blocked. Allow them in the browser settings.', 'Meldingen zijn geblokkeerd. Sta ze toe in de instellingen van je browser.'));
      }
    } catch (e) {
      // Private windows and some browsers have no push service at all.
      toast(`${t('Notifications could not be turned on', 'Meldingen konden niet aan')}: ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="section stack">
      <h2>{t('Notifications', 'Meldingen')}</h2>
      <p className="faint small" style={{ margin: 0 }}>
        {t(
          'Notifications when your rest is over, as an evening reminder to move, and when you reach your daily goal; also when the app is in the background or the screen is off. Per device.',
          "Meldingen als je rust voorbij is, als herinnering 's avonds om te bewegen en als je je dagdoel haalt; ook als de app op de achtergrond staat of je scherm uit is. Per apparaat.",
        )}
      </p>
      {support === 'supported' ? (
        <>
          <button className="btn block" disabled={busy} onClick={() => void toggle()}>
            {on ? t('Turn off notifications on this device', 'Meldingen op dit apparaat uitzetten') : t('Turn on notifications on this device', 'Meldingen op dit apparaat aanzetten')}
          </button>
          {on && (
            <button
              className="link-btn small"
              onClick={async () => {
                const { sent } = await api.pushTest();
                toast(sent ? t('Test notification sent', 'Testmelding verstuurd') : t('No device to send to', 'Geen apparaat om naar te sturen'));
              }}
            >
              {t('Send a test notification', 'Stuur een testmelding')}
            </button>
          )}
        </>
      ) : (
        <p className="small muted" style={{ margin: 0 }}>
          {support === 'install-first'
            ? t(
                'On iPhone and iPad, add the app to your home screen first (Share → Add to Home Screen), then open it from there and turn notifications on.',
                'Op iPhone en iPad zet je de app eerst op je beginscherm (Deel → Zet op beginscherm). Open hem daarvandaan en zet de meldingen aan.',
              )
            : t('This browser does not support notifications.', 'Deze browser ondersteunt geen meldingen.')}
        </p>
      )}
    </section>
  );
}

function DataSection() {
  const fileRef = useRef<HTMLInputElement>(null);

  const importFile = async (file: File) => {
    if (!confirm(t('Importing replaces all current data. Continue?', 'Importeren vervangt alle huidige gegevens. Doorgaan?'))) return;
    try {
      await api.importJson(JSON.parse(await file.text()));
      toast(t('Data imported', 'Gegevens geïmporteerd'));
      setTimeout(() => location.reload(), 600);
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <>
      <section className="section stack">
        <h2>{t('Data', 'Gegevens')}</h2>
        <p className="faint small" style={{ margin: 0 }}>
          {t(
            'Database backups happen on the server. Exports are for your own copy or to move your data.',
            'Back-ups van de database gebeuren op de server. Exports zijn voor je eigen kopie of om gegevens te verhuizen.',
          )}
        </p>
        <div className="list">
          <a className="list-row" href="/api/export/json" download>
            <div className="grow">
              <div className="title">{t('Export everything', 'Alles exporteren')}</div>
              <div className="sub">{t('JSON file with profile, programs and all workouts', 'JSON-bestand met profiel, programma’s en alle trainingen')}</div>
            </div>
          </a>
          <a className="list-row" href="/api/export/sets.csv" download>
            <div className="grow">
              <div className="title">{t('Export sets as CSV', 'Sets exporteren als CSV')}</div>
              <div className="sub">{t('Every logged set, for spreadsheets', 'Elke gelogde set, voor spreadsheets')}</div>
            </div>
          </a>
          <button className="list-row" onClick={() => fileRef.current?.click()}>
            <div className="grow">
              <div className="title">{t('Import from an export file', 'Importeren uit exportbestand')}</div>
              <div className="sub">{t('Replaces the current data; also works with exports from version 1.0', 'Vervangt de huidige gegevens; werkt ook met exports uit versie 1.0')}</div>
            </div>
          </button>
        </div>
        <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importFile(e.target.files[0])} />
      </section>
    </>
  );
}

function AboutSection() {
  const info = useInfo();
  return (
    <section className="section stack">
      <h2>{t('About the app', 'Over de app')}</h2>
      <Link className="btn block" to="/ai">
        {t('AI settings and usage', 'AI-instellingen en verbruik')}
      </Link>
      <div className="panel small muted stack" style={{ gap: 4 }}>
        <div>
          AI:{' '}
          {info.aiConfigured
            ? t(`on, ${info.aiModel}`, `aan, ${info.aiModel}`)
            : t('off (rule-based programs, the coach only shows facts)', 'uit (regelgebaseerde programma’s, de coach toont alleen feiten)')}
        </div>
        {info.user && info.authMode !== 'none' && (
          <div>
            {t('Signed in as', 'Ingelogd als')} {info.user.name ?? info.user.username}
          </div>
        )}
        <div>
          {t('Version', 'Versie')} {versionLabel(info.version)}
        </div>
        <div>
          {t('MET values', 'MET-waarden')}: 2024 Adult Compendium of Physical Activities (Herrmann et al., J Sport Health Sci 2024),{' '}
          <a href="https://pacompendium.com" target="_blank" rel="noreferrer">
            pacompendium.com
          </a>
        </div>
      </div>
      {info.authMode !== 'none' && (
        <button
          className="btn block"
          onClick={async () => {
            const res = await api.logout();
            location.href = res.redirect ?? '/';
          }}
        >
          {t('Sign out', 'Uitloggen')}
        </button>
      )}
    </section>
  );
}

/** Daily points goal, the activity a gym workout counts as, and the user's own activities. */
function ActivitySettingsSection() {
  const { data, setData } = useLoad(() => Promise.all([api.activitySettings(), api.activityTypes(true)]));
  const [goal, setGoal] = useState('');
  const [editing, setEditing] = useState<ActivityType | 'new' | null>(null);
  if (!data) return null;
  const [settings, { types }] = data;
  const active = types.filter((ty) => ty.isActive);
  const custom = types.filter((ty) => ty.source === 'custom');

  const save = async (update: Parameters<typeof api.saveActivitySettings>[0]) => {
    try {
      const next = await api.saveActivitySettings(update);
      setData([next, { types }]);
      toast(t('Saved', 'Opgeslagen'));
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const reloadTypes = async () => setData([settings, await api.activityTypes(true)]);

  return (
    <section className="section stack" id="activity">
      <h2>{t('Activity points', 'Bewegingspunten')}</h2>
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault();
          const n = parseInt(goal, 10);
          if (Number.isInteger(n)) void save({ dailyPointsGoal: n }).then(() => setGoal(''));
        }}
      >
        <span>{t('Daily goal (points)', 'Dagdoel (punten)')}</span>
        <div className="row" style={{ gap: 8 }}>
          <input
            className="input num"
            type="number"
            inputMode="numeric"
            min={10}
            max={2000}
            placeholder={String(settings.dailyPointsGoal)}
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            style={{ flex: 1 }}
          />
          <button className="btn" disabled={!goal}>
            {t('Save', 'Opslaan')}
          </button>
        </div>
      </form>
      <p className="faint small" style={{ margin: 0 }}>
        {t(
          '100 points is about 10,000 steps. What a day falls short is added to the next day; what it has extra is taken off. A new goal counts from today.',
          '100 punten is ongeveer 10.000 stappen. Wat je op een dag tekortkomt, komt bij de volgende dag; wat je te veel hebt, gaat ervan af. Een nieuw doel geldt vanaf vandaag.',
        )}
      </p>

      <label className="field">
        <span>{t('A finished gym workout counts as', 'Een afgeronde krachttraining telt als')}</span>
        <select className="select" value={settings.defaultWorkoutActivityTypeId} onChange={(e) => void save({ defaultWorkoutActivityTypeId: Number(e.target.value) })}>
          {ACTIVITY_CATEGORIES.map((c) => {
            const items = active.filter((ty) => ty.category === c);
            return items.length ? (
              <optgroup key={c} label={categoryName(c)}>
                {items.map((ty) => (
                  <option key={ty.id} value={ty.id}>
                    {ty.name} ({decimal(ty.met.toFixed(1))} MET)
                  </option>
                ))}
              </optgroup>
            ) : null;
          })}
        </select>
      </label>

      <ActivityNotifications settings={settings} save={save} />

      <div className="spread">
        <h3>{t('Own activities', 'Eigen activiteiten')}</h3>
        <button className="link-btn small" onClick={() => setEditing('new')}>
          {t('Add', 'Toevoegen')}
        </button>
      </div>
      {custom.length === 0 && editing !== 'new' && (
        <p className="faint small" style={{ margin: 0 }}>
          {t('Missing an activity? Add it with your own MET value. Compendium values stay as published.', 'Mis je een activiteit? Voeg hem toe met een eigen MET-waarde. Waarden uit het Compendium blijven zoals gepubliceerd.')}
        </p>
      )}
      {custom.length > 0 && (
        <div className="list">
          {custom.map((ty) => (
            <button key={ty.id} className={`list-row${ty.isActive ? '' : ' unavailable'}`} onClick={() => setEditing(ty)}>
              <div className="grow">
                <div className="title">{ty.name}</div>
                <div className="sub">
                  {categoryName(ty.category)} · {decimal(ty.met.toFixed(1))} MET{ty.isActive ? '' : ` · ${t('hidden', 'verborgen')}`}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
      {editing && (
        <CustomActivityForm
          key={editing === 'new' ? 'new' : editing.id}
          type={editing === 'new' ? null : editing}
          onDone={() => {
            setEditing(null);
            void reloadTypes();
          }}
        />
      )}
    </section>
  );
}

function CustomActivityForm({ type, onDone }: { type: ActivityType | null; onDone: () => void }) {
  const [name, setName] = useState(type?.name ?? '');
  const [category, setCategory] = useState<ActivityCategory>(type?.category ?? 'other');
  const [met, setMet] = useState(type ? String(type.met) : '');
  const value = parseFloat(met.replace(',', '.'));
  const valid = name.trim().length > 0 && Number.isFinite(value) && value >= CUSTOM_MET_MIN && value <= CUSTOM_MET_MAX;

  const submit = async () => {
    try {
      if (type) await api.updateActivityType(type.id, { name: name.trim(), category, met: value });
      else await api.createActivityType({ name: name.trim(), category, met: value });
      toast(t('Saved', 'Opgeslagen'));
      onDone();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  const toggle = async () => {
    try {
      await api.updateActivityType(type!.id, { isActive: !type!.isActive });
      onDone();
    } catch (e) {
      toast((e as Error).message);
    }
  };

  return (
    <div className="panel stack">
      <label className="field">
        <span>{t('Name', 'Naam')}</span>
        <input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid-2">
        <label className="field">
          <span>{t('Category', 'Categorie')}</span>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value as ActivityCategory)}>
            {ACTIVITY_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {categoryName(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>MET ({decimal(CUSTOM_MET_MIN.toFixed(1))}–{decimal(CUSTOM_MET_MAX.toFixed(1))})</span>
          <input className="input num" inputMode="decimal" value={met} onChange={(e) => setMet(e.target.value)} />
        </label>
      </div>
      <p className="faint small" style={{ margin: 0 }}>
        {t('Changing the MET later keeps the points already logged.', 'Als je de MET later wijzigt, blijven al gelogde punten gelijk.')}
      </p>
      <div className="row">
        <button className="btn primary" style={{ flex: 1 }} disabled={!valid} onClick={() => void submit()}>
          {type ? t('Save', 'Opslaan') : t('Add activity', 'Activiteit toevoegen')}
        </button>
        {type && (
          <button className="btn" onClick={() => void toggle()}>
            {type.isActive ? t('Hide', 'Verbergen') : t('Show', 'Tonen')}
          </button>
        )}
        <button className="btn ghost" onClick={onDone}>
          {t('Cancel', 'Annuleren')}
        </button>
      </div>
    </div>
  );
}
