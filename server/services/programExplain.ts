// Explains in plain language how a program was put together, using the same rules that
// built it (programTemplates.ts, the AI validation in programGenerator.ts and the
// progression engine), so the program screen can show "why" without guesswork.
import type { Goal, MovementPattern, MuscleGroup, Profile, Program, ProgramDay, ProgramExplanation } from '../../shared/types.ts';
import { formatKg, langOf, loc, pick, type Lang, type Localized } from '../i18n.ts';
import { getExercise } from './exercises.ts';
import { exercisesPerSession, REGION, scheme, supersetRest } from './programTemplates.ts';

const GOAL: Record<'en' | 'nl', Record<Goal, string>> = {
  en: { hypertrophy: 'muscle growth', strength: 'strength', conditioning: 'conditioning', fat_loss: 'fat loss while keeping muscle' },
  nl: { hypertrophy: 'spiermassa', strength: 'kracht', conditioning: 'conditie', fat_loss: 'vetverlies met behoud van spieren' },
};

const LEVEL: Record<'en' | 'nl', Record<Profile['level'], string>> = {
  en: { beginner: 'beginner', intermediate: 'intermediate', advanced: 'advanced' },
  nl: { beginner: 'beginner', intermediate: 'gevorderd', advanced: 'ervaren' },
};

/** What a program for this goal is for, what to expect of a block, and why its sets, reps and rest look the way they do. */
const GOAL_WHY: Record<Goal, { aim: Localized; measure: Localized; scheme: Localized }> = {
  hypertrophy: {
    aim: loc(
      'This program is meant to build muscle. Muscle grows when you train each muscle group with enough hard sets, close to but not at failure, and slowly ask more of it. So the program spreads its sets over all major muscle groups and lets reps and weight climb.',
      'Dit programma is bedoeld om spiermassa op te bouwen. Spieren groeien als je elke spiergroep met genoeg zware sets traint, dicht bij maar niet tot falen, en er langzaam meer van vraagt. Daarom verdeelt het programma de sets over alle grote spiergroepen en laat het herhalingen en gewicht oplopen.',
    ),
    measure: loc(
      'It works when you do more reps or more weight with the same exercises over the block, even if it is one rep at a time. Visible change takes longer than one block.',
      'Het werkt als je in de loop van het blok met dezelfde oefeningen meer herhalingen of meer gewicht doet, al is het één herhaling per keer. Zichtbaar verschil duurt langer dan één blok.',
    ),
    scheme: loc(
      'Medium reps let you do enough hard work per muscle without the joints and recovery taking the hit of very heavy sets. The rest is long enough to repeat the effort in the next set.',
      'Met een gemiddeld aantal herhalingen doe je genoeg zwaar werk per spier, zonder dat gewrichten en herstel de klap van heel zware sets krijgen. De rust is lang genoeg om de inspanning in de volgende set te herhalen.',
    ),
  },
  strength: {
    aim: loc(
      'This program is meant to make you stronger in the big lifts. Strength is partly muscle and partly skill: you get better at moving heavy weight by practising it, rested, with good technique. So the main lifts are heavy with few reps, and the smaller exercises support them.',
      'Dit programma is bedoeld om je sterker te maken in de grote oefeningen. Kracht is deels spiermassa en deels vaardigheid: je wordt beter in zwaar tillen door het uitgerust en met goede techniek te oefenen. Daarom zijn de hoofdoefeningen zwaar met weinig herhalingen, en ondersteunen de kleinere oefeningen ze.',
    ),
    measure: loc(
      'It works when the weight on the main lifts goes up over the block, or your estimated 1RM under Progress does.',
      'Het werkt als het gewicht op de hoofdoefeningen in de loop van het blok omhoog gaat, of je geschatte 1RM onder Voortgang.',
    ),
    scheme: loc(
      'Few reps leave room for heavy weight, and long rest means the next set is limited by your strength rather than your breath. Isolation exercises use more reps, because they are there to add muscle and spare the joints.',
      'Weinig herhalingen geven ruimte voor zwaar gewicht, en door lange rust wordt de volgende set begrensd door je kracht en niet door je adem. Isolatie-oefeningen hebben meer herhalingen, omdat ze er zijn om spiermassa toe te voegen en gewrichten te sparen.',
    ),
  },
  conditioning: {
    aim: loc(
      'This program is meant to improve your fitness and work capacity: doing more work in the same time and recovering faster, while keeping your whole body strong.',
      'Dit programma is bedoeld om je conditie en werkvermogen te verbeteren: meer werk doen in dezelfde tijd en sneller herstellen, terwijl je hele lichaam sterk blijft.',
    ),
    measure: loc(
      'It works when the same workout feels easier, or you finish it with more reps. For your heart and lungs, add cardio: gym work alone covers only part of that.',
      'Het werkt als dezelfde training makkelijker voelt, of als je hem met meer herhalingen afmaakt. Voeg voor hart en longen cardio toe: krachttraining alleen dekt daar maar een deel van.',
    ),
    scheme: loc(
      'Higher reps and short rest keep your heart rate up; the weights are lighter because of that.',
      'Meer herhalingen en korte rust houden je hartslag hoog; de gewichten zijn daardoor lichter.',
    ),
  },
  fat_loss: {
    aim: loc(
      'This program is meant to keep your muscle and strength while you lose fat. Losing fat comes mainly from eating less than you use; training tells your body to keep its muscle meanwhile. So the exercises stay challenging instead of turning into light work with endless reps.',
      'Dit programma is bedoeld om spiermassa en kracht te behouden terwijl je vet verliest. Vet verliezen komt vooral door minder te eten dan je verbruikt; training vertelt je lichaam om intussen de spieren te houden. Daarom blijven de oefeningen uitdagend, in plaats van licht werk met eindeloos veel herhalingen.',
    ),
    measure: loc(
      'It works when your weights stay the same, or still go up, while your body weight goes down. Slower progress than usual is normal when you eat less.',
      'Het werkt als je gewichten gelijk blijven, of nog omhoog gaan, terwijl je lichaamsgewicht daalt. Langzamere vooruitgang dan normaal hoort erbij als je minder eet.',
    ),
    scheme: loc(
      'The compound lifts stay heavy enough to give your muscles a reason to stay. Rest is a bit shorter, so more work fits in a session.',
      'De samengestelde oefeningen blijven zwaar genoeg om je spieren een reden te geven om te blijven. De rust is iets korter, zodat er meer werk in een training past.',
    ),
  },
};

const LEVEL_WHY: Record<Profile['level'], Localized> = {
  beginner: loc(
    'As a beginner you progress on few sets. The program keeps the volume low, so you can learn the movements and recover well.',
    'Als beginner ga je al vooruit met weinig sets. Het programma houdt het volume laag, zodat je de bewegingen leert en goed herstelt.',
  ),
  intermediate: loc(
    'At your level the weight no longer goes up every session. The program builds up over a whole block and ends with lighter workouts to recover.',
    'Op jouw niveau gaat het gewicht niet meer elke training omhoog. Het programma bouwt op over een heel blok en eindigt met lichtere trainingen om te herstellen.',
  ),
  advanced: loc(
    'At your level progress is slow and recovery limits it. The program builds up over a whole block and ends with lighter workouts to recover.',
    'Op jouw niveau gaat vooruitgang langzaam en is herstel de grens. Het programma bouwt op over een heel blok en eindigt met lichtere trainingen om te herstellen.',
  ),
};

/** Why a program has an exercise with this movement pattern. */
const PATTERN_WHY: Record<MovementPattern, Localized> = {
  horizontal_push: loc('the main pressing movement, away from your chest', 'de belangrijkste duwbeweging, van je borst af'),
  vertical_push: loc('pressing overhead, which works the shoulders harder than pressing forward', 'drukken boven je hoofd, zwaarder voor de schouders dan naar voren duwen'),
  horizontal_pull: loc('rowing, to balance all the pressing and strengthen the upper back', 'roeien, als tegenwicht voor al het duwen en voor een sterke bovenrug'),
  vertical_pull: loc('pulling down from above, the main movement for the width of your back', 'van boven naar je toe trekken, de belangrijkste beweging voor een brede rug'),
  squat: loc('the main leg movement, bending the knees under load', 'de belangrijkste beenbeweging, je knieën buigen onder belasting'),
  lunge: loc('one leg at a time, for balance and to even out left and right', 'één been tegelijk, voor balans en om links en rechts gelijk te houden'),
  hinge: loc('bending at the hips, the main movement for the back of your legs', 'buigen vanuit de heupen, de belangrijkste beweging voor de achterkant van je benen'),
  chest_iso: loc('extra work for the chest without tiring the triceps', 'extra werk voor de borst zonder de triceps te vermoeien'),
  shoulder_iso: loc('extra work for the side of the shoulders, which pressing barely reaches', 'extra werk voor de zijkant van de schouders, waar duwen nauwelijks bij komt'),
  rear_delt: loc('the back of the shoulders, to balance pressing', 'de achterkant van de schouders, als tegenwicht voor duwen'),
  quad_iso: loc('extra work for the front of the thighs without loading the back', 'extra werk voor de voorkant van je bovenbenen zonder de rug te belasten'),
  hamstring_iso: loc('bending the knee against resistance, which hip hinges do not train', 'de knie buigen tegen weerstand, wat heupbewegingen niet trainen'),
  glute_iso: loc('extra work for the glutes with little load on the back', 'extra werk voor de billen met weinig belasting op de rug'),
  calf: loc('calves get little from the other leg exercises', 'kuiten krijgen weinig mee van de andere beenoefeningen'),
  biceps: loc('extra work for the front of the arms after pulling', 'extra werk voor de voorkant van de armen na het trekken'),
  triceps: loc('extra work for the back of the arms after pressing', 'extra werk voor de achterkant van de armen na het duwen'),
  core: loc('a stable trunk, which helps in every heavy lift', 'een stabiele romp, waar je bij elke zware oefening iets aan hebt'),
};

const MUSCLE: Record<MuscleGroup, Localized> = {
  chest: loc('chest', 'borst'),
  back: loc('back', 'rug'),
  shoulders: loc('shoulders', 'schouders'),
  quads: loc('quads', 'quadriceps'),
  hamstrings: loc('hamstrings', 'hamstrings'),
  glutes: loc('glutes', 'billen'),
  biceps: loc('biceps', 'biceps'),
  triceps: loc('triceps', 'triceps'),
  calves: loc('calves', 'kuiten'),
  core: loc('core', 'core'),
  lower_back: loc('lower back', 'onderrug'),
  traps: loc('traps', 'trapezius'),
  forearms: loc('forearms', 'onderarmen'),
  adductors: loc('adductors', 'adductoren'),
  abductors: loc('abductors', 'abductoren'),
  neck: loc('neck', 'nek'),
};

/** "a, b and c" */
function joined(words: string[], lang: Lang): string {
  if (words.length < 2) return words.join('');
  return `${words.slice(0, -1).join(', ')} ${lang === 'nl' ? 'en' : 'and'} ${words[words.length - 1]}`;
}

/** One line per exercise: its movement and why it is there, the muscles it trains, and its superset partner. */
function exerciseReasons(day: ProgramDay, lang: Lang): string[] {
  const T = (en: string, nl: string) => (lang === 'nl' ? nl : en);
  return day.exercises.map((e) => {
    const def = getExercise(e.exerciseId);
    if (!def) return e.name;
    const helpers = def.secondary.filter((m) => m !== def.primary).map((m) => pick(MUSCLE[m], lang));
    const muscles = pick(MUSCLE[def.primary], lang) + (helpers.length ? T(`, with help from ${joined(helpers, lang)}`, `, met hulp van ${joined(helpers, lang)}`) : '');
    const partners = day.exercises.filter((p) => p !== e && e.superset && p.superset === e.superset).map((p) => p.name);
    const paired = partners.length ? T(` Superset with ${joined(partners, lang)}.`, ` Superset met ${joined(partners, lang)}.`) : '';
    return `${e.name}: ${pick(PATTERN_WHY[def.pattern], lang)}. ${T('Trains', 'Traint')} ${muscles}.${paired}`;
  });
}

/** Sets per muscle group in one round through all days, most first: a primary muscle counts 1, a helper half. */
export function setsPerRound(days: ProgramDay[]): { muscle: MuscleGroup; sets: number }[] {
  const totals = new Map<MuscleGroup, number>();
  for (const e of days.flatMap((d) => d.exercises)) {
    const def = getExercise(e.exerciseId);
    if (!def) continue;
    totals.set(def.primary, (totals.get(def.primary) ?? 0) + e.sets);
    for (const m of def.secondary) totals.set(m, (totals.get(m) ?? 0) + e.sets / 2);
  }
  return [...totals].map(([muscle, sets]) => ({ muscle, sets })).sort((a, b) => b.sets - a.sets);
}

const rest = (s: number) => (s % 60 === 0 ? `${s / 60} min` : s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} min` : `${s} s`);
const range = (s: { sets: number; repMin: number; repMax: number }) => `${s.sets} × ${s.repMin}–${s.repMax}`;

export function explainProgram(program: Program, profile: Profile | null): ProgramExplanation[] {
  const lang = langOf(profile);
  const T = (en: string, nl: string) => (lang === 'nl' ? nl : en);
  const out: ProgramExplanation[] = [];
  const days = program.days;
  const n = days.length;
  const hasSupersets = days.some((d) => d.exercises.some((e) => e.superset));

  if (profile) {
    const why = GOAL_WHY[profile.goal];
    out.push({
      title: T('Goal of this program', 'Doel van dit programma'),
      text: [
        pick(why.aim, lang),
        pick(LEVEL_WHY[profile.level], lang),
        pick(why.measure, lang),
        ...(profile.limitations && program.source === 'template'
          ? [
              T(
                `Your profile mentions: "${profile.limitations}". The fixed rules cannot read that, so check the exercises yourself: swap one that does not suit you, or set it to "never use".`,
                `In je profiel staat: "${profile.limitations}". De vaste regels kunnen dat niet lezen, dus loop de oefeningen zelf na: wissel een oefening die niet bij je past, of zet hem op "niet gebruiken".`,
              ),
            ]
          : []),
      ],
    });
  }
  if (program.source === 'ai' && program.rationale) {
    out.push({ title: T('Why the AI built it this way', 'Waarom de AI het zo heeft opgebouwd'), text: program.rationale.split(/\n+/).filter((line) => line.trim()) });
  }

  out.push(
    program.source === 'ai'
      ? {
          title: T('Who made it', 'Wie het heeft gemaakt'),
          text: [
            T(
              'The AI designed this program. It got your profile, your equipment, the list of exercises the app knows (with your favourites marked and the exercises you never want left out), your recent workouts and exercises that are stalling.',
              'De AI heeft dit programma ontworpen. Die kreeg je profiel, je apparatuur, de lijst met oefeningen die de app kent (met je favorieten gemarkeerd en zonder de oefeningen die je niet wilt), je laatste trainingen en oefeningen die stagneren.',
            ),
            T(
              'The app checks the answer before saving it: unknown, unavailable or excluded exercises are replaced or dropped, every rep range gets at least two reps of room, and supersets are only allowed between neighbouring exercises. If the answer is unusable, a rule-based program is made instead.',
              'De app controleert het antwoord voordat het wordt opgeslagen: onbekende, niet-beschikbare of uitgesloten oefeningen worden vervangen of geschrapt, elke rep-range krijgt minstens twee herhalingen speling, en supersets mogen alleen tussen oefeningen die naast elkaar staan. Is het antwoord onbruikbaar, dan komt er een regelgebaseerd programma.',
            ),
          ],
        }
      : {
          title: T('Who made it', 'Wie het heeft gemaakt'),
          text: [
            T(
              'The app built this program from your profile with fixed rules (no AI is set up, or the AI answer was unusable). The same profile and favourites always give the same program.',
              'De app heeft dit programma met vaste regels opgebouwd uit je profiel (er is geen AI ingesteld, of het AI-antwoord was onbruikbaar). Hetzelfde profiel en dezelfde favorieten geven daardoor altijd hetzelfde programma.',
            ),
          ],
        },
  );

  const names = days.map((d) => d.name).join(', ');
  const fullBody = days.every((d) => {
    const regions = new Set(d.exercises.map((e) => getExercise(e.exerciseId)).flatMap((def) => (def ? [REGION[def.pattern]] : [])));
    return regions.has('lower') && regions.has('push') && regions.has('pull');
  });
  const first = days[0]?.name ?? T('the first', 'de eerste');
  const last = days[n - 1]?.name ?? T('the last', 'de laatste');
  out.push({
    title: T('Schedule', 'Schema'),
    text: [
      T(
        `${n} training day${n === 1 ? '' : 's'}: ${names}. They rotate; after ${last} you start again at ${first}.`,
        `${n} trainingsdag${n === 1 ? '' : 'en'}: ${names}. Ze rouleren; na ${last} begin je weer bij ${first}.`,
      ),
      T(
        `The block is ${program.totalWorkouts} workouts: ${program.rounds} rounds through the days. It is not tied to the calendar: train once a week or four times, the next workout is always the next day in the rotation and nothing is skipped when you train less.`,
        `Het blok is ${program.totalWorkouts} trainingen: ${program.rounds} rondes door de dagen. Het hangt niet aan de kalender: train één keer per week of vier keer, de volgende training is altijd de volgende dag in de rotatie en er wordt niets overgeslagen als je minder traint.`,
      ),
      ...(n > 1
        ? [
            fullBody
              ? T(
                  'Every day trains your whole body, with different exercises. So each muscle group gets its turn however often you train, and the variation between days spares the same joints and movements.',
                  'Elke dag traint je hele lichaam, met andere oefeningen. Zo komt elke spiergroep aan de beurt, hoe vaak je ook traint, en de afwisseling tussen dagen ontziet dezelfde gewrichten en bewegingen.',
                )
              : T(
                  'Splitting the work over different days lets one part of your body recover while you train another, and gives room for more exercises per muscle group than one workout can hold.',
                  'Door het werk over verschillende dagen te verdelen herstelt het ene deel van je lichaam terwijl je het andere traint, en is er ruimte voor meer oefeningen per spiergroep dan in één training passen.',
                ),
          ]
        : [T('With one training day every workout trains your whole body, so it does not matter how much time is between them.', 'Met één trainingsdag traint elke training je hele lichaam, dus maakt het niet uit hoeveel tijd ertussen zit.')]),
    ],
    bullets: days.filter((d) => d.focus).map((d) => `${d.name}: ${d.focus}`),
  });

  if (profile) {
    const perSession = exercisesPerSession(profile);
    out.push({
      title: T('Exercises per session', 'Oefeningen per training'),
      text: [
        T(
          `You have ${profile.sessionMinutes} minutes per session; about ${perSession} exercises fit in that.`,
          `Je hebt ${profile.sessionMinutes} minuten per training; daar passen ongeveer ${perSession} oefeningen in.`,
        ) +
          (hasSupersets
            ? T(
                ' Exercises that do not get in each other’s way are paired into supersets (push with pull, legs with upper body): one set of each, then rest. That fits more work into the same time; you can turn it off in your profile.',
                ' Oefeningen die elkaar niet in de weg zitten zijn gekoppeld tot supersets (duwen met trekken, benen met bovenlichaam): één set van elk, dan rust. Zo past er meer werk in dezelfde tijd; je kunt het uitzetten in je profiel.',
              )
            : profile.supersets
              ? ''
              : T(
                  ' Supersets are off in your profile, so you finish all sets of an exercise before the next one.',
                  ' Supersets staan uit in je profiel, dus je maakt alle sets van een oefening af voordat je aan de volgende begint.',
                )),
        T(
          'The most important compound exercises come early, because they train the most muscle and need you fresh; isolation exercises fill in what they miss.',
          'De belangrijkste samengestelde oefeningen komen vroeg in de training, omdat ze de meeste spieren trainen en je daar fris voor moet zijn; isolatie-oefeningen vullen aan wat ze missen.',
        ),
        ...(program.source === 'template'
          ? [
              T(
                'Each training day has a fixed order of movement patterns, the most important first. Per pattern the app takes one of your favourites if it fits your equipment; otherwise the first exercise from its core list that does, with loaded exercises ahead of bodyweight ones. Exercises you never want are skipped.',
                'Elke trainingsdag heeft een vaste volgorde van bewegingspatronen, de belangrijkste eerst. Per patroon neemt de app een van je favorieten als die met jouw apparatuur kan; anders de eerste oefening uit de vaste lijst die kan, en oefeningen met gewicht gaan voor oefeningen met lichaamsgewicht. Oefeningen die je niet wilt, worden overgeslagen.',
              ),
            ]
          : []),
      ],
    });

    for (const d of days) out.push({ title: T(`Why these exercises: ${d.name}`, `Waarom deze oefeningen: ${d.name}`), text: [], bullets: exerciseReasons(d, lang) });

    const volume = setsPerRound(days);
    const sets = (v: number) => (lang === 'nl' ? String(v).replace('.', ',') : String(v));
    out.push({
      title: T('Sets per muscle group', 'Sets per spiergroep'),
      text: [
        T(
          `One round through ${n === 1 ? 'the training day' : n === 2 ? 'both days' : `all ${n} days`} gives each muscle group this many sets. An exercise counts fully for the muscle it is meant for and half for the muscles that help.`,
          `Eén ronde door ${n === 1 ? 'de trainingsdag' : n === 2 ? 'beide dagen' : `alle ${n} dagen`} geeft elke spiergroep zoveel sets. Een oefening telt helemaal mee voor de spier waar hij voor bedoeld is en half voor de spieren die helpen.`,
        ),
        T(
          'More sets give more growth up to a point, after which they mostly cost recovery. How much you get per week depends on how often you train; Fitness → Progress shows what you actually did.',
          'Meer sets geven meer groei, tot een punt waarna ze vooral herstel kosten. Hoeveel je per week doet hangt af van hoe vaak je traint; Fitness → Voortgang laat zien wat je echt deed.',
        ),
      ],
      bullets: volume.map((v) => `${pick(MUSCLE[v.muscle], lang)}: ${sets(v.sets)}`),
    });

    const compound = scheme(profile.goal, true, profile.level);
    const isolation = scheme(profile.goal, false, profile.level);
    out.push({
      title: T('Sets, reps and rest', 'Sets, herhalingen en rust'),
      text: [
        pick(GOAL_WHY[profile.goal].scheme, lang),
        T(
          `Your goal is ${GOAL.en[profile.goal]}, your level ${LEVEL.en[profile.level]}. ${program.source === 'template' ? 'These prescriptions go with that:' : 'As a guideline the app uses, for that goal:'}`,
          `Je doel is ${GOAL.nl[profile.goal]}, je niveau ${LEVEL.nl[profile.level]}. ${program.source === 'template' ? 'Daarbij horen deze voorschriften:' : 'Als richtlijn gebruikt de app bij dat doel:'}`,
        ),
      ],
      bullets: [
        T(
          `Compound exercises (several joints, like squats and bench press): ${range(compound)} reps, ${rest(compound.restSeconds)} rest.`,
          `Samengestelde oefeningen (meerdere gewrichten, zoals squat en bankdrukken): ${range(compound)} herhalingen, ${rest(compound.restSeconds)} rust.`,
        ),
        T(
          `Isolation exercises (one joint, like a curl): ${range(isolation)} reps, ${rest(isolation.restSeconds)} rest.`,
          `Isolatie-oefeningen (één gewricht, zoals een curl): ${range(isolation)} herhalingen, ${rest(isolation.restSeconds)} rust.`,
        ),
        ...(hasSupersets
          ? [T(`In a superset the rest comes after the whole round: ${rest(supersetRest(profile.goal))}.`, `In een superset geldt de rust na de hele ronde: ${rest(supersetRest(profile.goal))}.`)]
          : []),
        T(
          'Every rep range has room (for example 8–12): you add reps first and weight after that.',
          'Elke rep-range heeft speling (bijvoorbeeld 8–12): zo kun je eerst herhalingen toevoegen en pas daarna gewicht.',
        ),
      ],
    });
  }

  out.push({
    title: T('Starting weights', 'Startgewichten'),
    text: [T('The first weight for each exercise comes from the best source available, in this order:', 'Het eerste gewicht per oefening komt uit de beste bron die er is, in deze volgorde:')],
    bullets: [
      T(
        'Your previous program, if you did this exercise there with the same reps: the weight you built up carries over.',
        'Je vorige programma, als je deze oefening daar met dezelfde herhalingen deed: het opgebouwde gewicht gaat mee.',
      ),
      T(
        'Your last session with this exercise, converted to the new reps through your estimated 1RM.',
        'Je laatste training met deze oefening, omgerekend via je geschatte 1RM naar de nieuwe herhalingen.',
      ),
      T(
        'Otherwise a careful estimate based on body weight and level. An AI suggestion is capped, so it is never absurdly heavy or light.',
        'Anders een voorzichtige schatting op basis van lichaamsgewicht en niveau. Een voorstel van de AI wordt daarbij begrensd, zodat het nooit absurd zwaar of licht is.',
      ),
    ],
  });

  out.push({
    title: T('How weights change', 'Hoe de gewichten veranderen'),
    text: [
      T(
        'After every workout the app works out the next target for each exercise. A fixed rule does that (double progression), never the AI. Adding reps first and weight after that keeps the steps small enough to sustain:',
        'Na elke training berekent de app per oefening het volgende doel. Dat doet een vaste rekenregel (double progression), nooit de AI. Eerst meer herhalingen en dan pas meer gewicht houdt de stappen klein genoeg om vol te houden:',
      ),
    ],
    bullets: [
      T(
        'Reach the top of the range in all sets without going to failure and the weight goes up one step (two if it was clearly too light). You then build up again from the bottom of the range.',
        'Haal je in alle sets de bovenkant van de range zonder tot falen te gaan, dan gaat het gewicht één stap omhoog (twee bij ruim te licht). Je bouwt daarna weer op vanaf de onderkant.',
      ),
      T('Not there yet? The weight stays and you aim for one more rep per set.', 'Lukt dat nog niet, dan blijft het gewicht gelijk en mik je op één herhaling meer per set.'),
      T(
        'Below the minimum two sessions in a row, or clearly too heavy, and the weight drops by about 10%.',
        'Zit je twee trainingen op rij onder het minimum, of is het duidelijk te zwaar, dan gaat het gewicht ongeveer 10% omlaag.',
      ),
      T(
        `Weight steps follow your profile (for example ${formatKg(2.5, 'en')} for a barbell).`,
        `Gewichtsstappen volgen je profiel (bijvoorbeeld ${formatKg(2.5, 'nl')} voor een barbell).`,
      ),
    ],
  });

  const deloadTo = program.deloadFrom !== null ? Math.min(program.deloadFrom + n - 1, program.totalWorkouts) : null;
  const deloadRange = program.deloadFrom === deloadTo ? `${program.deloadFrom}` : `${program.deloadFrom}–${deloadTo}`;
  out.push(
    program.deloadFrom !== null
      ? {
          title: T('Deload', 'Deload'),
          text: [
            T(
              `Workout${n === 1 ? '' : 's'} ${deloadRange} (one round through the days) ${n === 1 ? 'is a' : 'are'} deload: about 60% of the sets at 90% of your working weight, to recover. Those workouts do not change your targets; in the next block you continue where you were.`,
              `Training ${deloadRange} (één ronde door de dagen) ${n === 1 ? 'is een' : 'zijn'} deload: ongeveer 60% van de sets op 90% van je werkgewicht, om te herstellen. Die trainingen veranderen je doelen niet; in het volgende blok ga je verder waar je was.`,
            ),
          ],
        }
      : {
          title: T('Deload', 'Deload'),
          text: [
            T(
              'This block has no deload. Beginners usually do not need one: the weights are still light enough to recover fully between sessions.',
              'Dit blok heeft geen deload. Voor beginners is dat meestal niet nodig: de gewichten zijn nog licht genoeg om tussen trainingen volledig te herstellen.',
            ),
          ],
        },
  );

  out.push({
    title: T('After the block', 'Na het blok'),
    text: [
      T(
        `After ${program.totalWorkouts} workouts the block is done and you make the next one. The weights you built up carry over. Stalling exercises are flagged, and with AI the next block gets variations for them.`,
        `Na ${program.totalWorkouts} trainingen is het blok klaar en maak je het volgende. Je opgebouwde gewichten gaan mee. Stagnerende oefeningen worden gemeld, en met AI krijgt het volgende blok daar varianten voor.`,
      ),
    ],
  });

  return out;
}
