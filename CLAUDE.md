# CLAUDE.md

Working agreements for this repository (Open Strength; called Overload until the rename).

## Language

- Code, comments, commits, PRs, release notes and documentation (`README.md`): **English**.
- Everything the user sees exists in **English (default) and Dutch**; the profile's `language` picks one.
  - Web: write text in place as `t('English', 'Nederlands')` (`web/src/i18n.ts`). Numbers through `kg()`/`decimal()`
    (42.5 in English, 42,5 in Dutch), dates through `locale()`.
  - Server: `loc(en, nl)` and `UserError(status, en, nl)` (`server/i18n.ts`); pick with `langOf(profile)`.
    Text that is stored (engine reasons, rule-based program/day names) is stored with both languages via
    `encode()` and read back with `pick()`, so switching language also covers existing data.
  - Curated exercises: English steps in `exerciseGuideEn.ts`, Dutch in `exerciseGuide.ts`; `localizeExercise`.
    Exercise names are English in both languages, also in AI text. Imported free-exercise-db exercises keep
    all their text in English.
  - The AI writes in the profile's language (`AI_LANGUAGE` in `server/i18n.ts`).

## Name

- The app is **Open Strength**; ids, images and resources use `open-strength` (Postgres: `open_strength`).
- Browser storage keys (`overload.*`, `overload-*`, IndexedDB `overload`) and cookie names (`overload_*`) keep the
  old name on purpose: renaming them would drop unsent sets and sessions on devices. Imports accept `app: 'overload'`.

## Stack

- Node 26 + TypeScript. The server runs `.ts` directly (type stripping), so there is no
  server build step; `npm run build` builds the PWA in `web/`.
- Fastify serves both the API and the built PWA from one image
  (`ghcr.io/x-real-ip/open-strength`). Don't split it into separate web/api images.
- PostgreSQL only, via `pg`. Schema changes are new entries appended to `migrations` in
  `server/db.ts`; never edit a migration that has shipped. Migrations must stay
  idempotent (`npm run migrate` runs as an init container on every rollout).

## Versions

- The release tag decides the version. CI passes it into the image as `APP_VERSION` (tag `v1.2.3` → `1.2.3`);
  other builds show `dev-<commit>`. `package.json` has no version.
- No version numbers in PRs or commits: not in titles, descriptions or files; the version is chosen when the
  release is published.
- Release notes come from release-drafter (PR titles and labels). PRs do not edit `CHANGELOG.md`: every PR
  adding lines at the same spot made each next PR conflict. Write a clear PR title instead.

## Deployment

- Deploy only via `x-real-ip/gitops` (`manifests/open-strength/`). No Kubernetes manifests in
  this repo.
- A release tag `v*` deploys: CI dispatches to gitops, which pins the image tag. Never
  push to `main` of gitops directly; Argo CD applies it immediately. Use a PR.

## AI

- Claude calls go through the official `@anthropic-ai/sdk` (`server/services/ai.ts`); other providers through
  the OpenAI-compatible chat API. Every call is recorded in `ai_usage`.
- AI settings saved in the app (`services/aiSettings.ts`, settings key `ai`) win over `AI_*` environment
  variables. Never send the API key to the browser. A stored or environment key goes only to the provider it was set for:
  picking another provider drops the stored key.
- Keep `MODEL_PRICES` in `aiSettings.ts` in line with the published price list.

## Exercise library

- `server/services/exercises.ts`: `CURATED` (67 exercises), `LIBRARY` (curated plus all of free-exercise-db)
  and `EXERCISES` (programmable: what programs, swaps and the AI may use). Rule-based templates pick a
  favourite first, otherwise from `CURATED` (`pickForPattern`).
- User marks live in `exercise_preferences` (`services/exercisePrefs.ts`). An excluded exercise must never
  reach a program: filter it out of the AI catalogue, `sanitizeAiProgram`, `pickForPattern`,
  `alternativesFor` and the replace route.
- Every curated exercise needs a Dutch guide in `exerciseGuide.ts`, English steps in `exerciseGuideEn.ts`, and two photos in
  `web/public/exercises/`; `server/tests/exercises.test.ts` enforces this.
- Imported exercises (`freeExerciseDb.ts`) come from `server/data/free-exercise-db.json`, pinned to a commit of
  `x-real-ip/free-exercise-db` by `npm run import:exercises`. Their names and instructions stay English, on
  purpose; photos load from the fork at the same commit. Pattern, load type and start factor are derived by
  `classifyPattern` and friends; add a case to the classification test when changing them.

## Push notifications

- Movement notifications (`services/activityPush.ts`): a one-minute timer started in `index.ts` checks the evening
  reminder and the daily goal; what was sent is kept under settings key `activity_push`, so restarts never send twice.
  Texts use numbers from `shared/activityPoints.ts` (`dayGoals`, `minutesForPoints`).
- Rest notifications use Web Push (`services/push.ts`, `web-push`). VAPID keys are generated once and kept in the
  settings table. The pending rest push is an in-memory timer: fine for one replica; a restart only drops a pending
  rest notification. The page schedules it only while hidden (`web/src/notifications.ts`), so it never doubles the beep.

## Progression engine

- Training weights come from `server/services/progression.ts` only: deterministic, based
  on logged sets. The AI never decides weights; it may explain them. AI start weights are
  clamped (`clampStartWeight`) and logged history always wins.
- Every change to the engine (progression, deload, stall detection, start weights)
  needs unit tests in `server/tests/`. Keep the spec example green: 12/11/10 at 40 kg with
  8–12 reps → stay at 40 kg, aim for 12/12/11.

## Workouts and programs

- Supersets follow `profile.supersets` everywhere (templates, AI prompt, `sanitizeAiProgram`). Changing it goes through
  `applySupersetSetting`, which never touches exercises, sets or weights.
- A skipped set is a `workout_sets` row with `completed = false`: every query for volume, records or progression filters
  on `completed`. In the engine it is a set not done, never a miss.
- `workouts.exercise_order` is the order of one workout; NULL follows the program. A superset always moves as a block
  (`applyOrder`).
- Finished workouts change only through `editWorkout` (`services/workoutEdit.ts`; the set routes answer 409): it recalculates the outcome, the next
  session's outcome and the targets that came from them. Targets set by hand and `from_weight` (what was prescribed) stay.
- The program explanation (`programExplain.ts`) is made from the program itself on every read, so it stays true after a
  swap. Don't store it; only the AI's own `rationale` is stored.

## Activity points

- Movement is the app's main purpose. Tabs: Today (activity dashboard; `/`), Week (`/activity`), Fitness, Coach,
  Profile. Everything about strength training sits under Fitness: `/fitness`, `/program`, `/exercises`, `/progress` keep
  their URLs and show `FitnessNav` at the top; the gym workout appears on Today as one way to earn points.
- `points = MET × minutes / 3.5` (rounded per entry), steps `/ 100`; daily goal 100 by default. Every calculation
  (points, kcal, the daily goal, ISO weeks in Europe/Amsterdam) lives in `shared/activityPoints.ts`, with tests in
  `server/tests/activityPoints.test.ts`. The server stores what it returns; the PWA uses it only for the preview and
  for queued entries. The UI and the AI never calculate points another way: the coach gets numbers via `activityFacts`.
- The goal is per day, with carry-over in both directions, without a limit or weekly reset (`dayGoals`): a day's goal is
  the daily goal plus what earlier days were short, minus what they had extra. It is never stored: it is added up from
  the points on every read, so correcting an old day is enough. `dailyGoals` in settings key `activity` keeps each goal
  with the date it started, so a new goal never changes earlier days. Weeks are only for overviews; they have no goal.
- MET values come from the 2024 Adult Compendium of Physical Activities (Herrmann et al., J Sport Health Sci 2024,
  pacompendium.com), seeded by `COMPENDIUM_2024_SEED` in `server/db.ts`. Compendium types are read-only (the API
  answers 403); don't change their values or merge activities. Corrections or additions go in a new migration that
  upserts on `compendium_code` and leaves `source = 'custom'` alone. Keep the credit under Profile → About the app.
- Entries keep `met_snapshot`, so later changes to a type never change history.
- A finished workout adds one entry (`workout_session_id` is unique, ON DELETE CASCADE) in the same transaction
  (`syncWorkoutActivity`); duration 5–180 min; a duration changed by hand (`duration_overridden`) is kept.
- Activity changes from the PWA go through the `pendingActivity` store (IndexedDB `overload`, version 2) with a
  client id per new entry; don't rename the store or the database.

## Home Assistant (optional link: steps in, points out)

- `services/homeAssistant.ts` reads the daily-steps sensor's history (REST, bearer token, short timeout) every 15 min
  and when Today opens (throttled), and stores the last value per Amsterdam day for the last 7 days with
  `daily_steps.source = 'home_assistant'`. A total typed in (`source = 'manual'`) is never overwritten. Settings key
  `home_assistant`; the token is never returned to the browser. Don't write to Home Assistant.
- Home Assistant reads the points and today's goal itself from `GET /api/integration/v1/activity`, with its own read-only token
  (`HOME_ASSISTANT_TOKEN`) that is valid for that route only. The numbers come from `todayGoal`.

## Open Nutrilog (optional link)

- Nutrition from Open Nutrilog is **context only**: the coach, program design, stall notes and a goal-clash note. It
  never reaches `progression.ts` or start weights; `server/tests/integration.test.ts` proves the advice is identical with
  and without it. Keep it that way.
- `/api/integration/v1/*` is bearer-token only (`INTEGRATION_TOKEN`, constant-time; 404 when unset), handled before the
  session in `authHook`. Calls out to Open Nutrilog (`services/nutrilog.ts`) have a short timeout, a 60 s cache and never
  throw; pages never wait for them (the PWA loads `/api/linked/nutrition` after rendering).
- When linked, the weight comes from there only: its weigh-ins arrive
  through `applyBodyWeight`; logging, removing or editing the weight here is refused, and nothing is sent to Open
  Nutrilog. It only reads: `GET /workouts`, `GET /activities` (logged by hand, with their MET; never steps, which are in
  its own activity factor) and `GET /strength-trend`. Don't add calls that write to Open Nutrilog.
- The app only reads `GET /phase` and `GET /days` (today's food, shown on Today and after a workout) from Open Nutrilog.

## Checks before a PR

```bash
npm run typecheck && npm test && npm run build
yamllint .
E2E_DATABASE_URL=postgres://… npm run test:e2e   # browser tests; also run in CI
```

Change UI text or flows? Update `e2e/flow.spec.ts` too: it clicks through the app by visible text, in both languages.

CI builds the image from the `Dockerfile`; there is no Docker setup for local use.
