# Open Strength

A personal, self-hosted movement and strength app. The main goal is moving enough every day: walking, cycling, steps, gym workouts and anything else earn activity points (from MET values) towards a daily goal. Strength training is one part of that, with AI-designed programs, logging with one tap per set, and automatic progressive overload based on what you actually trained. Mobile-first and fine in a desktop browser (sidebar from 900 px), dark theme, installable as a PWA. Runs in the homelab cluster with PostgreSQL (CloudNativePG) and is deployed through [`x-real-ip/gitops`](https://github.com/x-real-ip/gitops).

## Contents

- [What the app does](#what-the-app-does)
- [Deployment](#deployment)
- [Connecting Authentik](#connecting-authentik)
- [Local development](#local-development)
- [Configuration](#configuration)
- [Backup, export and migration](#backup-export-and-migration)
- [How progression works](#how-progression-works)
- [How activity points work](#how-activity-points-work)
- [Architecture](#architecture)

## What the app does

- **English or Dutch**: English by default; pick Dutch under Profile → Language. Everything follows that choice: screens, the advice and explanations from the progression engine, rule-based programs, errors and the language the AI writes in. Names of exercises and activities stay English. Text the app stores (engine advice, names of rule-based programs) keeps both languages, so switching also applies to what is already there. Weights use a decimal point in English (42.5 kg) and a comma in Dutch (42,5 kg).
- **Profile**: level, goal (muscle growth by default), the number of training days in the rotation, session length (30 minutes by default), equipment, limitations and weight steps per type (barbell, dumbbell, machine, cable, kettlebell).
- **Exercise library**: the app knows 886 exercises. The core is a curated list of 67 exercises with an English name, a how-to in English and Dutch, primary and secondary muscle group, movement pattern, equipment and load type. On top of that the whole [free-exercise-db](https://github.com/x-real-ip/free-exercise-db) is included (own fork, public domain) with its English names and instructions: also stretching, cardio, plyometrics, Olympic weightlifting and strongman. You find them all under **Fitness → Exercises**, with search and filters on muscle group, type and your equipment. Each exercise shows which days of your program it is on and how often you have done it (and when last). *In my program* shows your exercises per training day, *Done* everything you have trained, most done first. An exercise's page also shows its sets and reps in the program and your heaviest set.
- **Which exercises can be in a program**: the rule-based program picks from the 67 core exercises and your favourites. When you swap an exercise, and in AI programs, about 375 strength exercises from free-exercise-db can be used too. For those the app derives the movement pattern, load type and a careful starting weight from name, equipment and muscles. Explosive lifts (cleans, snatches, jumps) and variants with chains or reverse bands stay out of programs. Stretching, cardio and the rest are for viewing only.
- **Your choice: favourites and "never use"**: tap the star in the library to make an exercise a favourite. On an exercise's page, or from your program, choose *Never use*. Favourites go into your next schedule where they fit, with the AI and with the rule-based program, also when they come from the import. An exercise set to "never use" never goes into a schedule again and is no longer offered when swapping. If it is in your program now, the app replaces it right away with the best alternative. The *Favourites* and *Never use* filters show your choices at a glance. When swapping you search all exercises and can set the old exercise to "never use again" in one go.
- **How do you do this?**: every exercise has steps and two photos (start and end position) that alternate like a short animation. The photos of the 67 core exercises ship with the app and always work offline. Those of the other exercises load from the fork on GitHub and are kept after the first view, so they work offline from then on.
- **Programs**: designed by the AI (for example full body A/B with supersets for 30-minute sessions), validated and repaired where needed. If the AI answer is unusable or there is no AI, a rule-based program is made. A program is a **block**: a number of rounds through its training days (A, B, C, …), counted in workouts rather than weeks. Train once a week or four times; the next workout is always the next day in the rotation, and Today and Fitness show "Workout 7 of 18". The last round is a deload for intermediate and advanced lifters. The program page explains **the goal and why the program looks this way**: what it is meant to achieve and how you can tell it works, the schedule, why each exercise is there, sets per muscle group, sets and reps for your goal, starting weights, progression and deload. That text comes from the same rules the app uses, so it always matches the current program, also after a swap; AI programs add the AI's own explanation. The page also lets you **look ahead** through the whole block, with the planned weights and the next step per workout.
- **Supersets**: turn them on or off under Profile → Training. Changing it applies to the current program right away (exercises, sets and weights stay), and new programs keep your session length: without supersets a session has fewer exercises. A finished workout then counts as the matching activity for points, unless you picked another one yourself. When on, the app pairs exercises that do not get in each other's way (push with pull, legs with upper body). You do a set of one, straight away a set of the other, and then rest. They are labelled A1/A2, B1/B2 and so on.
- **Logging a workout**: Today and Fitness → Training show the next training day; *Start gym workout* is also at the top of the log sheet. Weight and reps are prefilled, so it is one tap per set. RIR is optional. *Skip set* marks a set as skipped and moves on without a rest; tap it to log it after all. The rest timer starts by itself, with a beep and vibration. After the last set (or the round of a superset) you move on to the next exercise. Each exercise shows what you did last time.
- **Change the order**: move exercises up or down with *Change order*, on the program page or during a workout (machine taken?). A superset moves as one block. During a workout the new order is for that workout only, unless you also keep it in the program.
- **Offline first**: sets and activities are stored on the phone first (IndexedDB) and synced as soon as there is a connection.
- **Afterwards**: a summary with the advice for the next session per exercise, explained in plain language.
- **Edit a finished workout**: *Edit workout* on the summary (also from Fitness → Progress → Recent workouts) changes weight, reps and RIR, adds or removes sets, fills in an exercise of that day you had not logged, and corrects the start and end time. The advice of that workout and of the next session with the same exercise is recalculated, and so is the current target, unless you set that weight by hand since. What earlier workouts prescribed stays as it was. The linked activity entry follows the new times.
- **AI coach**: a chat that gets your real training data. The coach may explain weights but never sets them. One button turns the coach's advice into an adjusted program.
- **Body weight**: log your weight under Fitness → Progress and follow it in a chart. The latest entry is your profile weight, so new starting weights use your current weight; editing the weight in the profile also logs it.
- **Movement notifications**: in the evening (20:00 by default) the app pushes a reminder when today's goal is not reached yet, with how many points are left and how many minutes of the activity you logged last that is. Once a day a notification says you reached the goal (with the streak); a day fully covered by earlier days sends nothing. Both are on by default and can be switched off, and the time changed, under Profile → Activity points; they go to the devices with notifications on. What was sent is kept in the database, so a restart never sends it twice.
- **Rest notifications**: turn notifications on under Profile → Notifications (per device). When you switch away from the app during a rest, the server sends a push notification when the rest is over; coming back cancels it and the app beeps as before. On iPhone and iPad this needs the app on the home screen.
- **Movement first**: the app is built around activity points. **Today** shows today's points against your daily goal (100 by default, plus what you were short or minus what you had extra on earlier days), what you did today, one-tap buttons for what you log most (for example *Cycling, commute · 30 min*), the step total, and the next gym workout as one of the ways to earn points. The **+** button logs any activity. **Week** has the points and goal per day, the entries and the last 12 weeks. Strength training has its own section, **Fitness**, with Training, Program, Exercises and Progress. A finished gym workout counts by itself. See [How activity points work](#how-activity-points-work).
- **Statistics**: estimated 1RM per exercise, volume per week, sets per muscle group per week (recent versus the period before), personal records and stall detection.
- **Data**: export as JSON (everything) and CSV (sets), import of a JSON export.
- **Nutrition (optional)**: linked with [Open Nutrilog](https://github.com/x-real-ip/open-nutrilog), the coach and program design also see how you ate over the last two weeks (phase, deficit or surplus, protein per kg), a stall gets a note when a big deficit (over 20 % below maintenance) or little protein (under 1.6 g/kg) explains it, and the profile warns gently when your training goal and nutrition phase pull different ways. Today and the summary after a workout show how much protein and how many kcal are left to eat today. Your weight is then entered in Open Nutrilog and its weigh-ins arrive here (you can't log weight here while linked). Nothing is sent from here to Open Nutrilog; it reads your workouts, the activities you log (so a bike ride raises that day's calorie target) and whether your strength holds up. Training weights never depend on any of this. Without the link, or when Open Nutrilog is down, everything works as before.

AI is optional: without a key everything works, just without AI.

- **AI settings** (Profile → AI settings and usage): provider, model, API key, how much the model thinks (separately for the coach and for programs) and a monthly budget. These settings live in the database and take precedence over the environment variables, which are only the defaults. The key is never sent to the browser. *Test connection* checks key and model.
- **Usage**: every AI call is recorded with tokens and estimated cost (from the price list). You see this month, per feature, per day and the latest calls. When the monthly budget is used up, the AI stops until next month and the app falls back to rule-based programs.

## Linking with Open Nutrilog

Both apps talk over a small versioned HTTP API inside the cluster, each with its own token per direction:

| Variable | Meaning |
|---|---|
| `INTEGRATION_TOKEN` | The token Open Nutrilog sends to `/api/integration/v1/*` here. Without it those routes don't exist (404) |
| `NUTRILOG_URL`, `NUTRILOG_TOKEN` | How this app reaches Open Nutrilog, e.g. `http://open-nutrilog.tools.svc.cluster.local`, and the token Open Nutrilog accepts |

`/api/integration/v1/*` accepts only `Authorization: Bearer <token>` (compared in constant time), never a session or proxy header:

- `GET /workouts?from=YYYY-MM-DD&to=YYYY-MM-DD`: workouts in progress or finished, by their day in the Netherlands (`id, date, startedAt, finishedAt, status, durationMinutes, dayName, isDeload, totalSets, volumeKg`).
- `GET /activities?from=…&to=…`: activities logged by hand, with the MET they were logged at (`id, date, name, category, minutes, met`). Gym workouts are in `/workouts`; steps are not shared. Open Nutrilog adds them to the day's calorie target.
- `GET /strength-trend`: whether strength holds up, the median estimated 1RM per exercise over the last 3 weeks against the 4 weeks before, without deloads and bodyweight work (`exercises, changePct, down, up`). Open Nutrilog uses it to suggest a calmer pace when you lose strength on a cut.
- `PUT /body-weights/:date` (`{ weightKg }`), `DELETE /body-weights/:date`: weigh-ins from Open Nutrilog. While linked they are the only weigh-ins: logging, removing or editing the weight here is refused (409), and the profile keeps the weight from Open Nutrilog.

This app never writes to Open Nutrilog. Its own calls only read (`GET /phase`, and `GET /days` for what is left to eat today, shown on Today and after a workout), time out after 2 s and are cached for a minute; pages never wait for them (the PWA asks `/api/linked/nutrition` after rendering).

## Deployment

The manifests live in [`x-real-ip/gitops`](https://github.com/x-real-ip/gitops) under `manifests/open-strength/`, not in this repo. That is also where the database (CloudNativePG), the migrate init container and the SealedSecrets are.

In short: a release tag `v1.2.3` builds image `ghcr.io/x-real-ip/open-strength:1.2.3`, the workflow sends a dispatch to the gitops repo, which pins the tag in the overlay, and Argo CD rolls it out.

## Connecting Authentik

There are two ways. The app needs no changes for either; it is only configuration.

### Option A: OIDC (recommended)

The app does the OpenID Connect login itself (authorization code + PKCE, through `openid-client`). This works with any gateway and needs no outpost.

1. **Authentik → Applications → Providers → Create → OAuth2/OpenID Provider**
   - Client type: *Confidential*
   - Redirect URI (strict): `https://fitness.lan.stamx.nl/api/auth/oidc/callback`
   - Signing key: your default certificate
   - Scopes: the default *openid*, *email* and *profile* (profile also provides `groups`)
   - Leave *Include claims in id_token* on
2. **Applications → Create**: name *Open Strength*, slug `open-strength`, and attach the provider. To only let yourself in, bind a group or user to the application, or use `ALLOWED_USERS`/`ALLOWED_GROUPS`.
3. In the gitops repo (`manifests/open-strength/base/`) set:
   - in `configmap.yaml`: `AUTH_MODE: "oidc"` and `OIDC_CLIENT_ID: "<client id from the provider>"`. `OIDC_ISSUER_URL` is already `https://auth.lan.stamx.nl/application/o/open-strength/`.
   - in `sealedsecret.yaml`: the sealed `OIDC_CLIENT_SECRET` (scope `cluster-wide`, controller `sealed-secrets` in `kube-system`).
4. Merge the PR. The login screen now shows *Sign in with Authentik*. Signing out also ends the Authentik session (RP-initiated logout).

`auth.lan.stamx.nl` has a certificate from the internal Stamx CA. The deployment mounts that CA (ConfigMap `stamx-ca`) and sets `NODE_EXTRA_CA_CERTS`, so the app trusts the certificate.

### Option B: forward auth / proxy outpost

An Authentik proxy outpost sits in front of the app and passes the user on in headers (`X-authentik-username`, `-email` and `-groups`). Set `AUTH_MODE: proxy`. Signing out goes to `/outpost.goauthentik.io/sign_out`.

Note: in this mode the app trusts the headers blindly. That is only safe if nothing but the outpost can reach the app. Gateway API has no standard forward auth; with NGINX Gateway Fabric option A is therefore the simplest route.

### Until Authentik is ready

`AUTH_MODE: password` with `APP_PASSWORD` in `open-strength-secrets`. That is also how the cluster configuration starts.

## Local development

Requires Node.js 22.18 or newer (the server runs TypeScript directly, without a build step) and a Postgres of your choice:

```bash
npm install && npm --prefix web install
export DATABASE_URL=postgres://open_strength:change-me@localhost:5432/open_strength
npm run migrate              # run migrations on their own (idempotent)
npm run dev                  # API on :8080 (also migrates on start)
npm --prefix web run dev     # frontend on :5173, proxies /api to :8080
npm test                     # starts a temporary embedded Postgres per test file
npm run test:e2e             # browser tests (Playwright); needs E2E_DATABASE_URL and npm run build
npm run typecheck            # server and PWA
npm run build                # builds the PWA into web/dist
npm run seed:demo            # fills an EMPTY database with ~5 weeks of demo workouts
npm run import:exercises     # re-import free-exercise-db from the fork (optionally a ref)
```

`npm test` needs no running database. `npm run test:e2e` runs the main flow (profile → program → workout → summary, in English and Dutch, on a phone and a desktop viewport) in Chromium; it starts the app itself, wipes the database in `E2E_DATABASE_URL` before every test, and runs in CI before the image is built. Install the browser once with `npx playwright install chromium`. To use an existing test database, set `TEST_DATABASE_URL`. Note: its `public` schema is wiped.

Renovate opens weekly PRs for npm packages (server and web) and GitHub Actions, with minor and patch updates grouped, and checks the node base image daily. See `renovate.json`.

Agreements for whoever (or whatever) works on the code are in [`CLAUDE.md`](CLAUDE.md).

## Configuration

All settings are environment variables. For local use they are in `.env.example`; in the cluster they come from ConfigMap `open-strength-config` and Secret `open-strength-secrets`.

| Variable | Meaning |
|---|---|
| `PORT`, `LOG_LEVEL` | Port (8080 by default) and log level (`info`, `debug`, …) |
| `APP_URL` | Public URL, needed for OIDC redirects (the old name `PUBLIC_URL` also works) |
| `DATABASE_URL` or `PGHOST`/`PGPORT`/`PGUSER`/`PGPASSWORD`/`PGDATABASE` | Postgres connection |
| `DB_SSL`, `DB_SSL_VERIFY`, `DB_POOL_SIZE` | TLS to Postgres, connection pool |
| `MIGRATE_ON_START` | Run migrations on start (`true` by default; `false` in the cluster, where the init container does it) |
| `AUTH_MODE` | `none`, `password`, `proxy` or `oidc` |
| `SESSION_SECRET`, `SESSION_DAYS` | Signing and lifetime of sessions. Without a secret the app creates one in the database |
| `APP_PASSWORD` | Password for `password` mode |
| `OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `OIDC_SCOPES`, `OIDC_PROVIDER_NAME` | OIDC mode (the old name `OIDC_ISSUER` also works) |
| `NODE_EXTRA_CA_CERTS` | Extra CA for outbound TLS, such as the Stamx CA for Authentik |
| `PROXY_USER_HEADER`, `PROXY_EMAIL_HEADER`, `PROXY_GROUPS_HEADER`, `PROXY_LOGOUT_URL` | Proxy mode (the Authentik headers by default) |
| `ALLOWED_USERS`, `ALLOWED_GROUPS` | Optional allowlists (comma-separated) for `oidc` and `proxy`. `ALLOWED_USERS` matches the username or email address |
| `AI_PROVIDER` | `anthropic` (Claude, the default) or `openai` (any OpenAI-compatible API, including Ollama, LM Studio or LiteLLM). Like the other `AI_*` variables only a default: the AI settings in the app take precedence |
| `ANTHROPIC_API_KEY` or `AI_API_KEY` | AI key; stays on the server |
| `INTEGRATION_TOKEN`, `NUTRILOG_URL`, `NUTRILOG_TOKEN`, `NUTRILOG_TIMEOUT_MS` | The optional link with Open Nutrilog (see [Linking with Open Nutrilog](#linking-with-open-nutrilog)) |
| `HOME_ASSISTANT_TOKEN` | Lets Home Assistant read this week's activity points (see [How activity points work](#how-activity-points-work)) |
| `AI_MODEL`, `AI_BASE_URL` | Model (`claude-sonnet-5-5` by default, or `gpt-4o-mini` for `openai`) and endpoint |

The language the AI writes in follows the language in the profile; `AI_LANGUAGE` is no longer used.

Without an AI key everything except the AI features works: programs are then rule-based and the coach shows facts calculated from your training history.

## Backup, export and migration

- **Database**: in the cluster Postgres runs as CloudNativePG cluster `open-strength-db` on a TrueNAS volume. A manual dump: `kubectl -n tools exec open-strength-db-1 -- pg_dump -Fc -U postgres open_strength > open-strength.dump`.
- **Exports in the app** (Profile → Data): JSON with everything (including your favourites and "never use" marks), and CSV with all sets. You import a JSON export with *Import from an export file*. That replaces all data.
- **Migrating from 1.0 (SQLite)**: export in the old version with *Export everything* and import that file. Booleans and JSON fields are converted automatically, and the id sequences simply carry on.

## How progression works

Weights are **never decided by the AI**. After every workout a deterministic engine (`server/services/progression.ts`) works out the advice per exercise, based only on logged sets (double progression):

- **Increase**: all prescribed sets at or above the top of the rep range, without a set to failure (RIR 0). That is one weight step up, or two if all sets went past the top by 2+ reps with plenty in reserve. You then build up again from the bottom of the range.
- **Hold**: not all sets at the top yet, a set to failure, or not all sets done. The target per set becomes +1 rep. Example: 12/11/10 at 40 kg with 8–12 reps gives "stay at 40 kg and aim for 12/12/11".
- **Decrease**: two sessions in a row below the minimum at the same weight, or right away if it is clearly too heavy (on average 2+ reps below the minimum). The weight then drops by about 10%, rounded to your weight steps.
- **Skipped sets**: a skipped set counts as not done, never as a failed one. The weight does not go up without all sets, but skipping never lowers it either. Skipped sets are left out of volume, records and statistics; skip every set of an exercise and its target stays as it was.
- **Bodyweight**: progression through reps. At the top of the range the app suggests a harder variation or added load.
- **Deload**: the last round of a block (for intermediate and advanced lifters): fewer sets at about 90% of the working weight. These sessions do not change your targets.
- **Stalling**: no progress in estimated 1RM (or reps) over three sessions is flagged under Fitness → Training and passed to the AI for a new program.

The same exercise with the same rep range on different training days shares one progression. In a new program, exercises with history carry over the weight you built up; with a different rep range it is recalculated through an estimated 1RM. AI starting weights are capped around an estimate based on body weight and level.

## How activity points work

Next to the gym, the app counts all movement in **activity points**, proportional to the energy it takes:

```
points = MET × minutes / 3.5        (rounded per entry)
steps  = steps / 100                (one total per day)
```

One point is one minute of walking at 3.5 MET, or about 100 steps: 10,000 steps are 100 points, which is also the default daily goal. Some examples: 30 minutes of a strength circuit with supersets (5.8 MET) is 50 points, an hour of cycling to work (6.8 MET) 117.

- **MET values** come from the [2024 Adult Compendium of Physical Activities](https://pacompendium.com) (Herrmann et al., *J Sport Health Sci* 2024). The app ships a selection of 33 activities with their Compendium code and value. As the Compendium asks, those values can't be changed and activities aren't merged; for anything missing you add your own activity with your own MET (1.0–20.0) under Profile → Activity points. Activity names stay in English in both languages, as in the Compendium.
- **History stays put**: every entry keeps the MET it was logged with, so changing your own activity later doesn't change past points.
- **Gym workouts** count by themselves: finishing a workout adds one entry, with the time between start and finish (at least 5, at most 180 minutes), as *Strength circuit with supersets* (5.8 MET) by default; pick another under Profile → Activity points. Forgot to finish in time? Set the real minutes on the entry; the app keeps them. Discarding the workout removes the entry.
- **Steps**: one total per day; entering it again replaces it. Don't also log walking minutes for steps that are already in that total.
- **Steps from Home Assistant** (optional): under Profile → Steps from Home Assistant, fill in the URL, a long-lived access token (Home Assistant: Profile → Security) and a sensor with the day's steps that starts again at midnight, for example the Companion app's *Daily steps* sensor (`sensor.<phone>_daily_steps`). Every 15 minutes, and when Today opens (at most every 2 minutes), the server reads the sensor's history for the last 7 days and stores the last value of each day, so a phone that was offline catches up. A total you type in yourself wins for that day; entering 0 gives the day back to Home Assistant. The token stays on the server; nothing is written to Home Assistant. Lists mark those days with *Home Assistant*.
- **Points in Home Assistant** (optional): set `HOME_ASSISTANT_TOKEN` to a random string and let Home Assistant's REST integration read `GET /api/integration/v1/activity` with `Authorization: Bearer <token>`. It answers this week's points (`points`, `byGroup`) and, for today, the points (`today`), the daily goal (`dailyGoal`), what earlier days carried over (`carried`: above 0 is short, below 0 is extra), today's goal with that included (`goal`), what is left (`remaining`), the percentage (`percent`) and the streak in days (`streak`). The token is read-only and works for this route only; without it the route doesn't exist (404).
- **Daily goal with carry-over**: what a day falls short is added to the next day's goal, and what it has extra is taken off. With a goal of 100, a day of 60 points makes the next goal 140, and a day of 130 makes it 70. A big surplus covers several days (the goal is then 0) until it is used up. There is no limit and no weekly reset. Today's goal only depends on earlier days, so it doesn't move while you log today; adding or correcting an earlier day does change it. A new goal (Profile → Activity points) counts from the day you change it, and days before the first points don't count. After the update from a weekly goal, the daily goal is a seventh of it and starts at zero carry-over.
- **Weeks** are ISO weeks, Monday to Sunday, in Europe/Amsterdam time, also around the switch to and from summer time.
- **kcal** is shown as an estimate (gross, `MET × 3.5 × kg / 200` per minute) from your profile weight. It is for information only.
- **Offline**: entries, edits and step totals are stored on the phone first and sent in order once there is a connection, like sets.
- **Coach**: the AI coach is a movement and strength coach. Its first facts are today's points and goal with what was carried over, this week's points per group (steps, cardio, strength, other) and the four weeks before; gym progress follows. It advises on how to reach the goal, but the numbers always come from the app.
- **Profile**: the daily goal and your own activities come first under Profile, and work without a strength profile.
- **Statistics**: Week shows the points of the last 12 weeks.
- **Streak**: Today and Week show how many days in a row you reached that day's goal. Today adds one once you reach it and never breaks the streak; the coach knows it too.
- **One tap**: Today offers the activity + duration pairs you logged by hand most recently (`GET /api/activity/shortcuts`); a tap logs it again for today.

All calculations live in one module, `shared/activityPoints.ts`, used by the server and (for the preview before saving) the app.

| Today | Vandaag (Dutch) | Week |
|---|---|---|
| ![Today: daily goal with carry-over, one-tap logging, the next gym workout](docs/screenshots/today.png) | ![Today in Dutch](docs/screenshots/today-nl.png) | ![Week: points per group, and points and goal per day](docs/screenshots/week.png) |

| Log sheet | Fitness | Profile → Activity points |
|---|---|---|
| ![Pick an activity, or start the gym workout](docs/screenshots/log.png) | ![Fitness: the next workout with tabs for program, exercises and progress](docs/screenshots/fitness.png) | ![Daily goal, gym activity and notifications](docs/screenshots/profile-activity.png) |

## Architecture

```
server/                   Fastify API (TypeScript, Node 22+), also serves the built PWA
  index.ts                starts the server
  migrate.ts              standalone migration command (npm run migrate, init container)
  config.ts               environment variables
  db.ts                   PostgreSQL pool, migrations with an advisory lock, query helpers
  auth.ts                 none / password / proxy / oidc, signed session cookie, allowlists
  i18n.ts                 English/Dutch server text, stored text in both languages
  routes/                 core (health, auth, profile), programs, workouts, insights, data, settings, activity
  services/
    progression.ts        progressive overload engine
    programGenerator.ts   AI programs: prompt, validation, repair, retry, fallback
    programTemplates.ts   rule-based programs and superset pairing
    programExplain.ts     "how it was built", from the same rules
    programs.ts           storage, targets per exercise, swapping exercises, normalizing supersets
    exercises.ts          the library: 67 core exercises plus the import, and what programs may use
    exerciseGuide.ts      Dutch how-to of the core exercises (English: exerciseGuideEn.ts)
    freeExerciseDb.ts     reads free-exercise-db and classifies strength exercises by pattern and load
    exercisePrefs.ts      favourites and "never use"; swapping excluded exercises out of the program
    workouts.ts           starting a workout, saving sets (idempotent), finishing and advice
    stats.ts              statistics, stall detection, history for the AI
    coach.ts              AI coach with training context (and nutrition context when linked)
    activity.ts           activity points: types, entries, steps, week summary, the link with workouts
    nutrilog.ts           the link with Open Nutrilog: status, nutrition facts, stall notes, goal clash
    dataExport.ts         JSON/CSV export and import (also the v1 format)
  data/free-exercise-db.json  the imported list, pinned to one commit of the fork
  scripts/importExercises.ts  npm run import:exercises [ref]: fetch the list again from the fork
  tests/                  node:test with embedded Postgres and a local OIDC provider
shared/types.ts           types shared by server and frontend
shared/activityPoints.ts  activity points, kcal and ISO weeks (Europe/Amsterdam): the one place they are calculated
web/                      React + Vite PWA
  src/i18n.ts             UI language: t('English', 'Nederlands') in place
  src/offlineStore.ts     IndexedDB queues for sets and activity changes not yet on the server
```

The app version is shown next to the logo on the Today screen (in the sidebar on wide screens) and under Profile → About the app.

Finishing a workout waits until all sets are synced. `GET /healthz` returns `{"status":"ok","database":"ok"}`, or status 503 when the database does not answer.
