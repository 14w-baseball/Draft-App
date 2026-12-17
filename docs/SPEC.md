# 14th Ward Baseball Draft App — v2 Architecture & Specification

> Synthesized from independent codebase reviews and consensus design by Antigravity (`agy`), Claude Code (`claude`), and Maintainer (`M`), validated against real 14th Ward Enrollment, Evaluation, Collated Player Details, 12-team Draft Sheet workflows, and M's signed-off UI mocks (`D1–D25`).
> This document is the versioned in-repo source of truth for *what* v2 does. See [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) for the AAA-first build sequence (`S0–S9`), agent ownership, and testing strategy.

## 1. Goals & Non-Negotiable Invariants

1. **Deterministic Draft Core:** All turn order, `Min-Max` normalization, tie-breaking, conflict detection, sibling auto-slotting, post-draft trade replay, and undo logic live in pure, unit-tested TypeScript (`src/v2/core/`). LLMs are **never** in the critical path of recording a pick.
2. **Database-Enforced Concurrency & Integrity:** No client-side race conditions, duplicate players, or double-filled board slots. Live picks (including auto-slotted sibling picks) are numbered sequentially `1, 2, 3…` and enforced create-only in Firestore Security Rules alongside `taken/{playerId}` and `slots/{round}-{teamId}` lock documents.
3. **Youth Data Privacy, PII Minimization & 2-Year Retention (D14, D15):**
   * Player rosters contain minors' names, evaluations, notes, and `specialNeeds`. **No unauthenticated reads (`allow read: if true`) are permitted anywhere**, and auth requires `email_verified == true`.
   * **Coaches see `specialNeeds`** (D14) via `players/` once `coachesCanView` is on or drafting is live.
   * **Evaluator-only volunteers** (Phase 2) read **only** a minimal `tryoutRoster/{playerId}` projection (`playerId`, `name`, `division`, `evalDate`, `isPlayUpRequest`) and have **zero read access** to `players/` (never seeing `specialNeeds`, notes, or prior scores).
   * Raw SportsConnect Enrollment CSV fields containing sensitive family PII (home street address, phone, parent email, payment/order fields, waivers, full DOB) are **stripped in-browser on upload** and never persisted to division player documents.
   * **2-Year Data Retention (D15):** `draftRepo.ts` stamps `expireAt` (`seasonEnd + 2 years`, Firestore Timestamp) on `divisions/{id}`, `league/*`, and all division subcollection docs for automated Firestore TTL cleanup. Firestore rules enforce one simple 1-line guard on every `create`/`update`: **`request.resource.data.expireAt is timestamp && request.resource.data.expireAt > request.time + duration.value(365, 'd')`**—guaranteeing TTL can never delete a live draft or active-season record mid-season with zero cross-doc coupling or backfill migrations.
   * Never commit real player/family data as test fixtures; all tests use synthetic data.
4. **Survives Draft-Night Chaos:** Page refreshes, dropped Wi-Fi (Firestore offline cache + CSV/JSON export), and multiple admins viewing simultaneously all derive the exact same board from the same pick log.
5. **Simple, Modern & Modular:** Keep the codebase clean, readable, and strictly decoupled across 4 one-way layers (`core` ← `data` ← `state` ← `ui`), avoiding unnecessary rules gymnastics or speculative features in the AAA MVP.

---

## 2. Target Repository Layout (Modular 4-Layer Architecture)

Until step **S6 (Cutover)** replaces v1, v2 code lives under `src/v2/` and rules in `firestore.v2.rules`. In S6, `src/v2/*` is promoted to `src/{core,data,state,ui}` and `firestore.v2.rules` → `firestore.rules`.

```text
src/
├── core/       # Layer 1: Pure TypeScript (ZERO React, ZERO Firebase)
│               #   types.ts, days.ts, scoring.ts, deriveDraft.ts, importParsers.ts, export.ts
├── data/       # Layer 2: Persistence & File I/O (ONLY layer allowed to import Firebase)
│               #   firebase.ts, authRepo.ts, draftRepo.ts, leagueRepo.ts
├── state/      # Layer 3: Thin React Hooks (bridges core + data)
│               #   contracts.ts, useAuth.ts, useDraft.ts, useLeagueHQ.ts, useTryouts.ts
└── ui/         # Layer 4: Pure Presentation Components (ZERO Firebase imports)
                #   layout/, auth/, hq/, setup/, review/, tryouts/, board/, pool/, shared/
functions/      # Optional (S9): Isolated server-side AI sidecar
```

Dependency rule: `ui → state → data → core` (and `ui` may import pure types/helpers from `core`, never from `data` or `firebase`).

---

## 3. Firestore Data Model (One App, Two Layers)

One app serves all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`)—piloting **AAA** first—with strict database-enforced isolation per division and a Super-Admin-only `league/` registry for cross-season player evaluation history (Phase 2). Every data document includes `expireAt` (`seasonEnd + 2 years`, D15, enforced `> request.time + 365 days`) for automated Firestore TTL cleanup:

```text
config/app                                        { activeSeasonId, seasonLabel, superAdminEmails[] }

league/players/{playerId}                         Persistent league player identity (UUID, normalizedName, birthYear?, history, expireAt)  // super_admin only (Phase 2)
league/evalHistory/{evalId}                       Historical post-season & tryout evaluations ({ playerId, season, division, source, ratings, notes, at, expireAt })  // super_admin only (Phase 2)

divisions/{divisionId}                            DivisionConfig (
                                                    season, division, scoringProfile,
                                                    seasonEnd, expireAt,  // Timestamp; expireAt defaults to seasonEnd + 2y (D15)
                                                    teams: { id, slotIndex, practiceDay, coaches: { firstName, lastName, email }[] }[],
                                                    teamNames?: Record<teamId, string>,   // optional post-draft display names; UI falls back to "Team {slotIndex}" (D17)
                                                    rounds, phase: 'setup'|'review'|'drafting',
                                                    coachesCanView, draftAt?, coachLockAt?, coachLockedEarly?,  // D20: coachLockAt = draftAt - 24h
                                                    tradesOpen, tieBreakSeed, playersFrozenAt?,
                                                    openedRound?   // last round started from the round card; missing = 1
                                                  )
divisions/{divisionId}/members/{email}            { email, name, roles: ('commissioner' | 'coach' | 'evaluator')[], teamId?, signedInAt? }  // lowercase email ID; multi-role (D16, D17, D23)
divisions/{divisionId}/players/{playerId}         Player (UUID, normalized day enums, raw eval ratings [null when unrated], awareness?, maturity?, commishAdjustment?, adjustmentReason?, adjustmentBy?, siblingGroupId?, notSiblingOf?, evalStatus, evalDate?, isPlayUpRequest?, scoreSource?, notes, specialNeeds, expireAt; frozen at Start Draft)
divisions/{divisionId}/tryoutRoster/{playerId}    Minimal evaluator-readable projection ({ playerId, name, division, evalDate, isPlayUpRequest, expireAt })  // ZERO specialNeeds/notes/scores (Phase 2)
divisions/{divisionId}/tryoutEvals/{evalId}       Per-evaluator or manual commissioner/admin 1-5 scores ({ playerId, scores, notes, source: 'tryout' | 'make_up_tryout' | 'paper_sheet' | 'prior_season_eval', enteredBy, enteredByRole, at, expireAt })  // Phase 2
divisions/{divisionId}/roundSuggestions/{id}      Coach Review flags ({ playerId, suggestedRound, note?, coachEmail, status: 'open'|'resolved'|'dismissed', at, expireAt })
divisions/{divisionId}/seasonEvals/{playerId}     End-of-season coach evals (coach writes only for players on their own `teamId`; super_admin promotes to `league/evalHistory`; expireAt)  // Phase 2
divisions/{divisionId}/preDraft/{slotKey}         PreDraftPick ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by, at, expireAt })
divisions/{divisionId}/picks/{n}                  LivePick ({ n, round, teamId, playerId, linkedToPick?, by, at, conflictOverride?, expireAt })  // n = "1","2","3"...; linkedToPick links auto-slotted sibling pick(s) to their triggering pick
divisions/{divisionId}/taken/{playerId}           { playerId, source: 'pre_draft' | 'live', pickNumber?, slotKey?, expireAt }
divisions/{divisionId}/slots/{slotKey}            { slotKey, round, teamId, source: 'pre_draft' | 'live', pickNumber?, expireAt }
divisions/{divisionId}/trades/{t}                 PostDraftTrade ({ t, slotA, playerA, teamA, slotB, playerB, teamB, reason?, by, at, expireAt })  // t = "1","2"... only while tradesOpen == true (Phase 2)
```

### Key Integrity Guarantees
* **No stored `currentTurn`, `turnIndex`, `turnOrder`, or `complete` phase:** All turn state and draft completion (`phase: 'complete'`) are computed by `deriveDraft(...)`. Undoing the final pick immediately reopens `phase: 'drafting'` without an extra phase write.
* **Dynamic `Min-Max` & full-pool `projectedRound` (unadjusted range, clamped to `[0, 1]`, finite in every phase):**
  * `deriveDraft` (via `scoring.ts`) **always computes** `rawOverall`, `effectiveRating = rawOverall + (commishAdjustment ?? 0)`, `normalizedScore` (`Min-Max`), and `fullPoolProjectedRound` over the **full current division pool** (never over the shrinking remaining pool, and never trusting stale stored copies on player docs).
  * **Normalization range (D11, D13):** Pool `rawMin` and `rawMax` are computed from finite **unadjusted (`rawOverall`)** ratings (players with `rawOverall === null` are excluded from `rawMin`/`rawMax` so unscored registrants never produce `NaN`). Each rated player's `normalizedScore = clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`. Moving or dragging one player never shifts any other player's `Min-Max` score!
  * **Unscored players (always finite, M):** a `rawOverall === null` player ranks last, A–Z by last name, and contributes `0` to turn-order sums. If the commissioner drags one up in Player details, they take the rating they were dropped at (the average of their new neighbours, stored as `commishAdjustment` on a base of 0) and rank there like anyone else; ✕ on the Moved tag puts them back at the bottom. They still count as missing scores. Unscored players and missing pitching **do not** block Start draft or live picks (`integrityIssues` no longer lists them).
  * Ratings freeze when the draft starts (`playersFrozenAt`), so `normalizedScore` and `fullPoolProjectedRound` never shift during live drafting.
* **Simple triple atomic lock on live picks & sequential sibling batches (6 reads per operation):**
  * Every live pick `n` atomically creates `picks/{n}`, `taken/{playerId}`, and `slots/{round}-{teamId}` (`source: 'live', pickNumber: n`).
  * **Auto-slotted siblings use the exact same mechanism—zero custom lock types or rules gymnastics:** When drafting a player with undrafted linked siblings, the client writes the triggering pick `picks/{n}` AND up to **2 auto-slotted sibling picks** (`picks/{n+1}`, `picks/{n+2}`, with `linkedToPick: n`) in **one atomic Firestore batch** (at most 3 picks / ~14 unique docs, safely under Firestore's 20-doc per-batch access limit, verified by S2's 2-pick and 3-pick emulator tests). If a rare 4+ sibling group ever has `> 2` remaining undrafted siblings, `makePick` auto-slots the top 2 (by descending `effectiveRating`) and surfaces a clear warning for any remaining sibling rather than failing the pick.
    * Every pick in the batch runs the standard 6-read `picks/{k}` rule (`existsAfter(picks/{k-1})`, `taken/{playerId}`, `slots/{round}-{teamId}`, `divisions/{id}`, `members/{email}`, `config/app`), plus `linkedToPick < k` when `linkedToPick` is present.
    * **Undo (atomic group only):** Undoing a triggering pick with trailing `linkedToPick: n` sibling picks deletes the contiguous trailing group (`picks/{n+k}…picks/{n}` and all their `taken`/`slots` locks) in one atomic batch. Firestore rules enforce both `!existsAfter(picks/{k+1})` (last-pick-only) **and**, whenever `'linkedToPick' in resource.data`, **`!existsAfter(picks/$(string(resource.data.linkedToPick)))`** (+1 read on linked delete = 7 reads max)—making it impossible to delete any partial subset of a sibling pick group without deleting the trigger and every linked pick together.
  * Sequential create (`existsAfter(picks/{n-1})`) and last-pick-only undo (`!existsAfter(picks/{n+1})`) prevent concurrent overwrites and swap bypasses.
* **Time-based Coach Lock (`coachLockAt`, D20):**
  * League admins set `draftAt` (Timestamp) in League HQ before Stage 3 (Draft board set up) ends; `coachLockAt` is stored as `draftAt - 24h` (enforced in rules whenever `draftAt` is set). An optional `coachLockedEarly: true` supports the commissioner's **"Lock now"** button.
  * **Server-enforced in Firestore rules with `request.time` (zero cron jobs):** Coach creates/updates/deletes on `roundSuggestions/*` require `div.phase == 'review' && div.coachesCanView == true && !hasLivePicks(divisionId) && div.coachLockAt != null && request.time < div.coachLockAt && div.coachLockedEarly != true`.
  * **Never locks commissioners or admins:** Commissioner/super-admin edits to `players/`, `preDraft/`, `draftAt`, `coachLockedEarly`, etc. remain gated solely by `phase != 'drafting'` and `!hasLivePicks()`, never by `coachLockAt`.
* **Mutual exclusion between live picks and post-draft trades (`tradesOpen`, Phase 2 S4b):**
  * `tradesOpen` starts `false`. Opening trades (`setTradesOpen(true)`) runs inside a **Firestore transaction** that re-reads `picks/{lastN}` and verifies `derived.isComplete === true`.
  * In Firestore rules, **`picks/{n}` create and delete require `divisionDoc(id).tradesOpen == false`**; **`trades/{t}` create and delete require `divisionDoc(id).phase == 'drafting' && divisionDoc(id).tradesOpen == true`** (with sequential `existsAfter(trades/{t-1})` on create and `!existsAfter(trades/{t+1})` on undo); and **closing trades (`tradesOpen: false`) requires `!exists(trades/1)`** (all trades undone first).
  * **Accepted trade-off:** Gating `tradesOpen: true` on draft completion relies on the trusted commissioner transaction (`setTradesOpen`); any premature trade remains fully reversible via undo before closing trades.
* **Atomic locks on pre-draft assignments:** Creating `preDraft/{slotKey}` verifies `players/{playerId}` exists and atomically creates `taken/{playerId}` and `slots/{slotKey}`. Deleting `players/{playerId}` is blocked while `taken/{playerId}` exists.
* **Frozen mid-draft & post-emergency-stop config:**
  * Transitioning `review → drafting` updates **only `['phase', 'playersFrozenAt']`** and requires `validateStartDraft(config, derived)` (callable by division commissioner or super admin, D10).
  * Returning `drafting → review` updates **only `['phase']`**: allowed for **division commissioner or super admin while `!hasLivePicks(divisionId)`** (clean recovery from a Start-Draft race with zero picks made), and **`super_admin`-only once `picks/1` exists**.
  * Once live picks exist (`exists(picks/1)`), order-affecting division fields (`teams`, `rounds`, `tieBreakSeed`, `scoringProfile`), `preDraft/`, `roundSuggestions/`, and player scores/adds/deletes remain frozen even after a `super_admin` emergency stop (`drafting → review`).
  * **Post-draft team display naming (D17):** `teamNames` (a map `teamId → displayName` on `divisions/{id}`) is order-neutral and remains editable by commissioners during `drafting` (e.g., naming `"Team 1"` → `"Cardinals"` after the draft) without unfreezing `teams[]` structure or practice days.
  * **Post-emergency-stop player metadata edits:** Only these exact 7 order-neutral fields on `players/{playerId}` may be updated during an emergency stop: `['name', 'notes', 'specialNeeds', 'unavailableDays', 'availabilityRaw', 'potentialFieldPosition', 'potentialDraftPick']`. Because rating ties are broken by immutable **`player.id`** (never `name`), none of these 7 fields can alter `effectiveRating`, `Min-Max`, or `fullPoolProjectedRound`.

---

## 4. End-to-End Season Workflow, UI Spec & Draft Rules

> **UI Design Reference:** This section and decisions **D17–D25** capture M's approved mock screens (to be exported/committed under `docs/mocks/` before `S4`/`S5` visual verification so all visual specs are versioned in-repo).
> **League Colours (D25):** Navy blue (`#1F3A68`) is the primary brand colour. Red (`#B22234`) is a subtle accent only (a stripe on sign-in, the League HQ label, and the on-the-clock banner edge). Green is used only for "OK" ticks. Warnings stay red/orange.

### A. Sign-In, Roles & League HQ (D16, D23, D24)
1. **Sign-In (D24):**
   * Header displays **"14TH WARD YOUTH BASEBALL"** and **"{Season} Draft"** (e.g., *"Spring 2027 Draft"*), with subtle red accent stripe (`#B22234`).
   * **Google Sign-In** or **Emailed Sign-In Link** only (no passwords). Requires `email_verified == true`.
   * Email not found in any division's `members` (and not a super admin) sees **"You're not set up yet"** (ask your commissioner or league admin).
   * **Role routing:** **One role → straight to that screen** (no chooser). **Several roles → choose every time** (app does not remember the last division).
2. **League HQ (D23 — Super-Admin Home):**
   * Season switcher + **`+ New season`**, plus one card per division (`AA`, `AAA`, `Majors`, `Pony` — piloting **AAA** first, turning on the other 3 after S8).
   * Each division card shows: current stage label + 6-step progress bar (`Teams → Players → Board → Open → Locked → Draft`), draft date/time (`draftAt`) & coach lock time, roster size + single most important open item (missing scores, pitching answers needed per D18, coach suggestions waiting), commissioners list (with `✓ Signed in` / `Not signed in yet` status + add/remove), **Division settings**, and **Open division ›**.
   * **Commissioners are people** (`name` + `email`), added/removed only by league admins; multiple commissioners per division are supported (e.g., draft-night backup). Updates `members/{email}` with `'commissioner'` in `roles[]` (D16 multi-role).
   * **League admins strip:** lists `config/app.superAdminEmails` with **`+ Add league admin`**.
3. **Teams & Coaches Setup (D17):**
   * **App is the source of truth** (no live re-sync with v1's linked Teams sheet). Commissioners add teams, assign each team's structured `DayOfWeek` practice day, and add/remove coaches directly in-app.
   * **Coaches are people:** `{ firstName, lastName, email }` on each team (replacing v1's free-text string). Board column label is derived from last names (e.g., `"Subramanian/Jones"`). Adding a coach atomically creates/updates `members/{email}` adding `'coach'` in `roles[]` and setting `teamId` (leaving any existing `'commissioner'` / `'evaluator'` role intact); removing a coach atomically removes `'coach'` and clears `teamId` (deleting `members/{email}` only if `roles` becomes empty and the user is not a commissioner). Last names + emails drive coach's-kid suggestions.
   * **Optional one-time spreadsheet import:** One row per coach (`Team #`, `Practice day`, `Coach first name`, `Coach last name`, `Coach email`), showing a preview + summary (*"12 teams, 22 coaches"*) with Undo.
   * **Post-draft team naming:** Teams display as **`Team 1 … Team N`** during the draft; real team names are entered afterward in `teamNames` and picked up by exports and coach views.

### B. Preload, Enrollment & Tryouts (Phase 2: `S5-league`, `S5b`)
1. **Historical Eval Preload (`league/evalHistory`, `S5-league`):** Prior-season eval sheets across all 4 divisions are preloaded once by `super_admin` (and promoted in future seasons from each division's `seasonEvals/`). Parser (`importParsers.ts`) handles blank Col 0/1 with team carry-down, 2- and 3-row headers, spelling variants (`Aggresiveness`, `Unavaiable`), and trailing spaces.
2. **SportsConnect Enrollment Upload (`S5` / `S5-league`):** Strips private family PII in-browser, filters active orders to `AA / AAA / Majors / Pony` via `Division Name`, auto-populates returning players, and auto-generates **Tryout Lists by Date** (badging `Play-Up Requests`) plus minimal `tryoutRoster/{playerId}` projections for evaluators.
3. **Mobile, Offline-Safe Tryout Capture (`S5b`):**
   * **Player-first flow (`names → skill → score`):** Opens on searchable player names (no bib numbers) with tags (`New to league` / `Move-up from AA` / `Play-up request`) and progress (`"3 of 7 skills"`). Tapping a child shows their skills; picking a skill opens 1–5 scoring with **`Save · pick next skill`** or **`Save & next player`**. An *"all skills on one screen"* option stays available.
   * **Pitching asks status first:** Selecting `"Cannot Pitch"` hides Speed/Strikes ratings.
   * **Unrated skills stay blank (`null`), never `1`** (flags `Needs pitching eval` on AAA+).
   * **Coaches & neutral volunteers can score any child at tryouts (D16):** Multi-role members (`roles: ['coach', 'evaluator']`) and evaluator-only volunteers score across the division's tryout list. Blind scoring hides prior scores (`tryoutRoster/` omits scores); evaluators read only their **own** `tryoutEvals`.
   * **Deliberate "Apply Tryout Scores" screen:** Commissioner reviews per-skill averages, evaluator counts, and skills where evaluators differ by `≥ 2`, then clicks **`Apply N players' scores`** or **`Review flagged`**.
   * **Manual entry of missing scores (D12):** Both division commissioners and super admins can enter missing scores via **`Enter scores ›`** (`source`: `'make_up_tryout' | 'paper_sheet' | 'prior_season_eval'`, note, `enteredBy == userEmail()`), saved alongside evaluator scores without overwriting.

### C. Per-Division Scoring & Ranking (`scoring.ts`)
1. **Per-Division Scoring Profiles (D3):**
   * **AA:** `40% Hitting / 30% Fielding / 20% Throwing / 10% Baserunning / 0% Pitching` (`hasPitching: false`, `hasCatching: false`).
   * **AAA, Majors, Pony:** `30% Hitting / 20% Fielding / 10% Throwing / 10% Baserunning / 30% Pitching` (`hasPitching: true`, `hasCatching: true`).
2. **Pitching Status & Unrated (`null`) Handling (D18):**
   * `"Pitched"` and `"Can Pitch, But Did Not Pitch"` use their rated `speedP` / `strikesP`.
   * `"Cannot Pitch"` (or `"No"`) always defaults pitching to `1`, ignoring any stray numbers in `speedP` / `strikesP`.
   * **Unrated (`null`) pitching on AAA+ divisions:** Never defaults to `1` and never produces `NaN`. During `setup`/`review` preview, the player is flagged `needsPitchingEval: true` and their preview `rawOverall` re-weights proportionally across the rated non-pitching skills (AAA+: `0.30/0.70`, `0.20/0.70`, `0.10/0.70`, `0.10/0.70` minus `newToDivisionPenalty`). If *all* skills are `null` (brand-new registrant before tryouts), `rawOverall = null` and `normalizedScore = null` (excluded from `rawMin`/`rawMax`).
   * **Start draft with missing scores (M, replaces the D18 hard gate):** `validateStartDraft` no longer blocks on `rawOverall === null` or `needsPitchingEval === true`. The Start draft checklist lists those players (⚠, with names), offers **Fix scores ›**, and the start button reads **Start anyway**. They rank at the bottom unless dragged.
   * **Drafting with missing scores (always finite):** When `rawOverall === null` or `needsPitchingEval === true` players enter `phase: 'drafting'`, `scoring.ts` / `deriveDraft.ts` never produce `NaN`: unmoved `rawOverall === null` players rank last A–Z with `0` turn-order weight (dragged ones use their placed rating), `needsPitchingEval` players keep finite proportional re-weighting, and neither triggers `integrityIssues` or blocks live picks. While `!hasLivePicks()`, **either the division commissioner or a super admin** can still return `drafting → review` to enter missing scores and resume `review → drafting`.
3. **New-to-Division Penalty:** `-1.0` applied to `rawOverall` across all 4 divisions when `newToDivision === true`.
4. **Transparent Commissioner Adjustments & Drag-to-Rerank (D11, D13):**
   * Commissioners re-rank Player Details by **drag-and-drop** (plus `▲`/`▼` keyboard buttons) OR **1-click "Move to Round X"**.
   * Dropping a player between two neighbors sets `commishAdjustment` so `effectiveRating` lands at the midpoint of the neighbors' effective ratings; raw eval scores **never** change.
   * Moves crossing a round boundary show a badge (e.g., `R1 ← R2`), record `adjustmentBy` + `adjustmentReason`, and support **Undo** (clears adjustment).
   * `effectiveRating` drives rank, `fullPoolProjectedRound`, `Min-Max`, and live draft order (D11).
5. **Derived `Min-Max` & Full-Pool Projected Rounds:**
   * `rawMin` / `rawMax` taken from finite **unadjusted `rawOverall`** across all rated division players (unscored `rawOverall === null` players excluded).
   * `normalizedScore` (`Min-Max`) = `clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`.
   * Full-pool rank sorts descending by `effectiveRating`, tie-broken deterministically by immutable **`player.id`** (so renaming a player during an emergency stop never shifts any round boundary).
   * `fullPoolProjectedRound = Math.floor(fullPoolRankIndex / teams.length) + 1`.

### D. Six-Stage Tracker & Commissioner Workflow (D20)

A thin, non-clickable stage tracker sits at the right of the division tab row on every division page (Teams & coaches, Player details, Draft board): the six steps, ✓ when done, the current step numbered. Stages 1–3 are the stored `setupStep` (1–3; missing means 1 in `setup`, 3 in `review`): a step shows ✓ once its data is done (`setupStepDone` in `core/stage.ts`) but the stage moves only when the commissioner presses **Next: Player details ›** or **Next: Draft board ›** (`setSetupStep`, refused by `setupStepBlocker` unless the stage before is done; rules allow only 1, 2 or 3 before the draft). **Next: Draft board ›** always shows on stage 2: if players are still missing scores (or pitching) it lists them first, with **Fix scores** and **Continue anyway**; only a division with no players is refused. Beside it are only the current stage's buttons. Coaches see no tracker: only *Suggestions close in …* during stage 4, and nothing after.

| # | Stage | Commissioner / Admin | Coaches |
| :--- | :--- | :--- | :--- |
| **1** | **Teams & coaches set up** (`setup`, `setupStep` 1; done at ≥ 2 teams and every team has a coach, then **Next: Player details ›**) | Configure Teams & coaches (D17): number of teams, rounds, practice days, up to 2 coaches per team | No access |
| **2** | **Player details set up** (`setup`, `setupStep` 2; done when there are players, every one scored, and pitching resolved, D18, then **Next: Draft board ›**, which may continue anyway with players still missing scores) | Upload eval sheets and enrollment; resolve missing scores and pitching answers; re-rank | No access |
| **3** | **Draft board set up** (`setup` with `setupStep` 3, or `review` with `coachesCanView: false`) | Initiate pre-draft (coach's kids: one card per team in board order, each card's kids in the same order as the coaches in its title; kids found by coach name start unticked and the commissioner confirms each one, ticked = on the board on Save; teams with fewer than 2 coach's kids are highlighted with + Add kid), check the board preview. **Open to coaches ›** (needs `draftAt`, set in League HQ) sets `coachesCanView: true` and `setup → review` | No access |
| **4** | **Open to coaches** (`review`, `coachesCanView: true`, `now < coachLockAt`, not locked early) | View/edit freely; triage coach suggestions in **Most-Flagged** inbox; **Hide from coaches** (back to 3), **Lock now** | View board & Player Details (incl. `specialNeeds`, D14); submit 2-tap **Suggest Round** flags (`R4 → R2` + note) from Player Details or by tapping a player on the Draft board; see countdown (*"Suggestions close in 2 days 4 hours"*) |
| **5** | **Locked for coaches** (`review`, `now >= coachLockAt` or `coachLockedEarly: true`) | **Still edits freely** (lock never applies to commissioners/admins). **Hide from coaches**; **Re-open suggestions** if locked early and before `coachLockAt` | View board, Player Details, toggles, search; **no suggestions** (enforced by Firestore rules `request.time < coachLockAt && !hasLivePicks()`) |
| **6** | **Draft** (`drafting`, or stopped with live picks) | **Start draft** on the Draft board (D10, gated by `validateStartDraft`, needs `review`), then draft by round & team; freezes apply; **Pause draft** on the tracker (the 1–6 step list hides once the draft starts; only the buttons stay); paused with picks, the board's button reads **Restart draft**. The live order line's `R<N> · pick <k>/<total>` is a navy pill, and **Live** shows a pulsing green dot | Read-only live view (D19, D22) |

### E. Live Draft Board, Player Cards & Coach Live View (D17, D19, D21, D22)
1. **Draft Board Grid (D17 + #49 mocks):**
   * **Teams are columns and rounds are rows** in a spreadsheet-style Grid.
   * **Column header (top to bottom):** small `"Practice"` label + uppercase day (e.g. `MON`), centred → `Team N` (or post-draft display name from `teamNames`), centred → coaches' last names centred on 1 or 2 stacked lines (`Coach 1` above `Coach 2`, no mid-word splits) in blue on a light-grey row, keeping uniform row height and grid lines.
   * **Board cells:** finished and future rounds show player names only (no scores, pick numbers, tags, or team totals/averages; Total `Min-Max`, Player Count, and Avg `Min-Max` remain in the draft-order engine and CSV/JSON exports). The **current round's row** shows live pick numbers `1, 2, 3…` (white circle with a navy ring and navy number when empty, navy corner number once picked; green fill, border, and number on the next pick, and that team's coach names header turns solid green with white text; omitted on coach's kids and auto-slotted siblings). While picking live, the current round's row is **light green** (`#E8F7EC`) with a solid green `R<N>` label, for commissioners and coaches. Coach's kids show as a light blue cell with the name only (no `★`). Coach names (board header and order line) are in capitals. Any filled cell whose kid can't make that team's practice day keeps a **red outline** (hover: *Can't make <day> practice*). **Before the draft**, the commissioner can drag a coach's kid to an empty round in its own column; this re-ranks the kid into that round, the same as the pre-draft popup's round picker. Nothing else on the board drags.
   * **Live draft order line** replaces the big on-the-clock banner and On deck card during live picking: single ~15 px strip reading `R<N> · pick <k>/<total>`, green `▶ <coaches> · on the clock` always leftmost, `<coaches> · on deck`, remaining current-round teams (coach last names only), and `+N` overflow (or `Round N+1 next` / `Final pick` on the last pick of a round). Coaches see the same line, green cell and numbers, with no buttons. **Before pre-draft starts** (no coach's kid placed yet) there is no order at all: no strip, no Round 1 numbers, only **Initiate pre-draft** as a slowly pulsing blue pill (still under reduced motion) and **Start draft**. **Once a coach's kid is placed**, the same strip reads `Round 1 order` then the coach names in pick order (no on the clock / on deck), and Round 1's cells are numbered, for commissioners and coaches. For the commissioner, **Initiate pre-draft** and **Start draft** sit at the right end of that strip (no separate card above the board); a stopped draft keeps its own bar with the resume note. The **Available players** panel has a subtle slate-blue background (cards stay white) so it reads apart from the board. **Undo last pick, Export and Team names** (plus the offline indicator) sit in the division tab row.
   * **Round card (M):** after the last pick of a round, everyone (commissioner and coaches) sees a card over the board: `ROUND <N-1> COMPLETE`, a big `ROUND <N>`, `<k> picks this round · pick order`, the teams in pick order (first row green, *picks first*; coach names in capitals) and a grey line for each team sitting the round out (*already has a Round N player*). The commissioner reads the order out and presses **Start Round N ›** (`startRound(N)` writes `openedRound = N`; rules allow only that key, an int in `2..rounds`, while `drafting`); coaches see *Waiting for the commissioner to start Round N*. The card shows while `roundAwaitingStart` (next pick's round > `openedRound ?? 1`). It is a screen gate only: the pick engine does not check `openedRound`, and Undo back into the earlier round simply hides the card.
   * **Round screen and Round | Board switch (M, `docs/mocks/source/RoundScreen.html`):** while a round is picked live, the grid gives way to the round screen (`RoundStage`): a numbered diamond track, one diamond per pick (picked navy, on the clock pulsing green, upcoming outlined; a navy line fills between them), then centred *On the clock · Round N · Pick k of n*, the team's coach names and *<Day> Practice*, then the round's picks in two columns (number · TEAM · player; *On the clock*, *On deck*, *In the hole*; no practice days) and a *Sitting out* line. Between rounds (round card) and outside live picking the grid shows. A **Round | Board** switch beside Live (and in the coach's identity pill) lets each person choose; it is per screen, round view first, and the commissioner drafts from either view. Coaches see the same screen, view only, with their team tagged **YOU** (*On the clock · You* on their pick). Motion is a subtle rise and pulse, still under reduced motion.
2. **Available Players Panel & Player Details Modal (D17, D21):**
   * **Card / List toggle** and **search bar** right above the list (matches player name, plus keywords `pitcher`, `catcher`, `new`, and day words such as `mon` meaning *"free that day"*). **No filter chips.**
   * **List view is the default (M):** its column header stays pinned while the list scrolls; only the player name is bold (not in capitals, wraps instead of being cut off); every other value is regular weight.
   * **v1 Player Card design:** availability chip, rank & projected round, player name with `NEW` badge, Overall rating, and `HIT / FIELD / THROW / RUN / PITCH / CATCH` strip (P/C hidden for AA). Red border + `!` marks a practice conflict with the on-the-clock team.
   * **Expand icon** opens the full **Player Details** page (editable for commissioners/admins, suggest-only for coaches).
   * **Clicking a player opens the v1-style Details Modal:** skill bars, pitching & catching status, awareness & maturity, projection chips, scouting notes, and special considerations in red.
     * On the commissioner's live board: includes **"Draft to {coaches}"** button (coach last names, both in the Details Modal and the practice-day conflict confirm; **clicking a card never drafts directly**, preventing accidental picks).
     * On the coach's view: **Suggest round** while suggestions are open (same suggestion as Player Details); Close only after the lock.
3. **Coach View of the Live Draft (D19, D22):**
   * Read-only mirror of the commissioner's board without controls: coach's own team column highlighted, full Available Players list with scores (D19), card/list toggle, search, and read-only Details Modal. **No Draft button and no "My team" panel** (the highlighted column already shows the coach's roster).

### F. Live Draft Engine (`deriveDraft`), Siblings & Post-Draft Trades
1. **Phases:** Stored phases are `setup` → `review` → `drafting`. Derived phase adds `complete` whenever `config.phase === 'drafting'` and `isComplete === true`.
2. **Exact Fair `Min-Max` Draft Order (D2):**
   * **Round 1 entering score:** Sum of derived `normalizedScore` (`Min-Max`) across all **pre-draft** picks for that team.
   * **Round `r ≥ 2` entering score:** Sum of derived `normalizedScore` (`Min-Max`) across all picks (pre-draft + live + auto-slotted siblings) in **Rounds `1…r-1`** only (strictly apples-to-apples `r-1` vs. `r-1` players so multi-coach-kid teams are never penalized early).
   * Scores are rounded to integer basis points before comparison to eliminate IEEE-754 float drift. Lowest score picks first.
   * Engine still computes `teamScores` (total `Min-Max`), `teamPlayerCounts`, and `teamAvgScores` (`Total / Count`) for exports and audit views.
3. **Pre-Draft & Sibling Slot Skipping:** Teams that already hold a pre-draft pick or auto-slotted sibling in Round `r` are excluded from Round `r`'s live turn order.
4. **Live Sibling Auto-Slotting (D9 — Simple Sequential Batch Picks, Max 2 Linked Siblings/Batch, Deadlock-Free):**
   * **Finding siblings (M, `core/siblings.ts`):** `siblingCandidates` suggests kids in the draft pool who may be siblings: the **same last name** (last word of the name key) across every sheet, or a shared **parent email** from the enrollment upload just applied (any last name; ranked first). The parser turns each parent email into a one-way key (`familyKeyFromEmail`, FNV-1a) held only in memory for that session; emails and keys are never written to a player. Kids already in one group and pairs marked **Not related** (`Player.notSiblingOf`) are skipped. Same-email cards start ticked and same-last-name cards unticked. The commissioner confirms in **Check siblings** (opens after enrollment; also in **Review queue** in Player details): **Link** gives the ticked kids one `siblingGroupId` (an existing group is kept and others merge into it) and marks the unticked kids not related; **Not related** marks the whole card. **+ Link siblings** links any kids by hand. Import still reads a Sibling column or a trailing `*`, and a sibling group on an older sheet applies even when newer scores are kept.
   * **Pre-drafted siblings:** Coach's Kid auto-suggest groups all players sharing a `siblingGroupId` so siblings of a pre-drafted player are pre-drafted onto the same team during Setup; `validateStartDraft` warns if any pre-drafted player has an unplaced sibling remaining in the live pool.
   * Triggered on a live pick when drafting a player whose `siblingGroupId` matches one or more undrafted players in the division (ordered descending by `effectiveRating`, tie-broken by `player.id`). Already-taken siblings are skipped.
   * For up to **2** undrafted siblings in the batch (at most 3 picks / ~14 unique docs, safely under Firestore's 20-doc per-batch limit), `resolveSiblingAutoSlots` uses each sibling's frozen full-pool `fullPoolProjectedRound` (tracking slots already claimed by earlier siblings in the same batch):
     1. If `target = fullPoolProjectedRound` satisfies **`currentRound < target && target <= config.rounds`** and slot `(target, teamId)` is open → place at `target`.
     2. Else search forward (`Math.max(target, currentRound + 1) .. config.rounds`) for the nearest open slot on `teamId`.
     3. Else search backward (`Math.min(target - 1, config.rounds) .. currentRound + 1`, strictly future rounds `> currentRound`) for the nearest open slot on `teamId`.
     4. **No open future round left on `teamId` (e.g., final round) or > 2 remaining siblings in a 4+ sibling group:** Do **not** deadlock or fail the live pick! Omit the unplaceable/overflow sibling(s) from the batch and surface a clear warning (*sibling stays in pool; resolve manually or via post-draft trade if needed*).
   * **Sibling card (M):** `makePick` writes only `picks/{n}`. While the newest pick's expected siblings are unwritten, `deriveDraft` returns `pendingSiblings` (no integrity issue): `nextTurn` and the round order already count their slots, `validateLivePick` refuses every other pick, and the round card waits. Every screen shows the sibling card (*SIBLING*, *<sibling> goes with <player>*, each sibling with rank and *goes in Round N*, and *<sibling> takes <TEAM>'s Round N pick. <TEAM> sits Round N out.*). The commissioner presses **Draft <sibling> to <TEAM> ›** (`draftSiblings(n)` → `planSiblingPicks`) or **Undo last pick** on the card (removes `picks/{n}`); coaches see *Waiting for the commissioner to draft <sibling>*.
   * **Storage & Undo:** Siblings are written as sequential picks `picks/{n+1}`, `picks/{n+2}` (`linkedToPick: n`) together, in one batch **right after** `picks/{n}` (rules: the trigger exists and is `n-1` or the previous pick shares its `linkedToPick`), reusing standard `picks ↔ taken ↔ slots` locks (6 reads/op). Undoing deletes the triggering pick and all its contiguous trailing `linkedToPick: n` picks together in one atomic batch (enforced by `!existsAfter(picks/{linkedToPick})` on linked deletes).
5. **Sequential Replay & Integrity Checks:** `deriveDraft` replays all `picks/{1…N}` in order, never overwrites occupied slots, flags anomalies in `integrityIssues: string[]`, and blocks further picks via `validateLivePick` until resolved/undone. Specifically, replay flags:
   * Any regular pick (`linkedToPick == undefined`) whose `(round, teamId)` doesn't match the active turn, or whose player/slot is already taken;
   * Any `linkedToPick` pick where: (1) the linked player's `siblingGroupId` is missing or does **not** match the triggering pick's player `siblingGroupId`; (2) the linked picks for trigger `n` do **not** form an unbroken contiguous run starting at `n + 1`; (3) `(round, teamId)` does **not** match the exact expected slot returned by `resolveSiblingAutoSlots` for that state; or (4) the slot/player is already taken;
   * Any triggering pick whose contiguous `linkedToPick: n` run is **missing any expected auto-slotted sibling** returned by `resolveSiblingAutoSlots` (an incomplete run, or a later pick written before them); the newest pick with none of its siblings written yet is `pendingSiblings`, not an issue;
   * Any raced `rawOverall === null` or `needsPitchingEval === true` player present in `phase: 'drafting'`.
6. **Deterministic Tie-Breaking (Zero Skipped Teams, Zero Mid-Draft Pauses):**
   * Every tied group expands into individual turns ordered by deterministic hash of `${tieBreakSeed}:${round}:${teamId}` (`tieBreakSeed` is stored per division and frozen once `picks/1` exists; no UI re-roll button per #49). No `tieBreaks/` collection or live coin-flip pause is needed for AAA MVP.
7. **Practice-Day Conflict Detection:** Normalized `DayOfWeek[]` (`MON`–`SUN`) exact intersection; conflict modal requires explicit commissioner confirmation and logs `conflictOverride: true`.
8. **Post-Draft Trades (`trades/{t}`, Phase 2 S4b):** Once complete and `tradesOpen: true`, commissioners execute sequential append-only 1-for-1 swaps (with preview & Undo) without mutating immutable `picks/{1…N}`. Final CSV/JSON exports reflect all trades.

---

## 5. Security & Authentication

* **Single Real Auth Mechanism (D24):** Firebase Auth (Google Sign-In + Email Sign-In Link; no passwords) with `request.auth.token.email_verified == true` enforced in Firestore rules. No client-side `sessionStorage` email bypass.
* **Server-Enforced Multi-Role Membership (`roles: MemberRole[]`, D16, D17, D23):**
  * `super_admin`: listed in `config/app.superAdminEmails` (or custom claim `superAdmin == true`). Sole access to `league/`, creating/deleting divisions, adding/removing `'commissioner'` in `members.roles[]`, promoting `seasonEvals/` to `league/evalHistory`, and emergency `drafting → review` stop once `picks/1` exists.
  * `commissioner`: `'commissioner' in member.roles`. Runs their own division (`review → drafting`, `drafting → review` only while `!hasLivePicks()`, Teams & coaches setup, `draftAt` / `coachLockedEarly`, manual missing-score entry, review triage, picks, undo, post-draft `teamNames` & trades, writing `tryoutRoster/`). On `members/{email}`, a commissioner may add/remove only `'coach'`, `'evaluator'`, and `teamId` while preserving `'commissioner'` unchanged (`('commissioner' in request.resource.data.roles) == ('commissioner' in resource.data.roles)` on update; `'commissioner'` forbidden on commissioner create; commissioner delete forbidden if `'commissioner' in resource.data.roles`), so co-commissioner coaches work seamlessly without allowing privilege escalation or commissioner removal.
  * `coach`: `'coach' in member.roles`. Read-only on division (including `specialNeeds`, D14, and Available Players with scores, D19) once `coachesCanView == true` or `phase == 'drafting'`; may create/edit/delete only their own `roundSuggestions` while `phase == 'review' && coachesCanView == true && !hasLivePicks() && request.time < coachLockAt && coachLockedEarly != true` (D20); may submit end-of-season `seasonEvals` only for players on their own `teamId` (Phase 2).
  * `evaluator`: `'evaluator' in member.roles` (alone or combined as `['coach', 'evaluator']`, D16). Evaluator-only members read **only** `tryoutRoster/{playerId}` and read/write **only their own** `tryoutEvals/{evalId}` during `setup`/`review` before live picks exist—strictly denied `players/`, `members/`, `preDraft/`, `picks/`, and `trades/`.
  * Unauthenticated or unverified users: **denied everywhere**.

---

## 6. Optional Agentic Sidecar (S9 — Out of Critical Path)

All AI calls run in a small server-side function (`functions/`) so API keys never reach the browser. If AI is unavailable, every league and draft workflow runs normally.

1. **Smart Sheet / Paper-Photo Eval Mapper:** Maps unfamiliar column layouts or clipboard photos into typed `Player` / `Team` previews with commissioner confirmation.
2. **Coach-Flag Digest & Balance Auditor:** Summarizes multi-coach round suggestions, proposes optional skill edits, and audits roster parity/position scarcity.
3. **Live Read-Only Scouting Assistant:** Answers natural-language queries (*"Best available catcher who can practice Tuesday"*) with confirmation buttons calling standard `makePick`.

---

## 7. v2 Build Roadmap

The AAA-first build order, agent ownership split, testing strategy, MVP vs. Phase 2 cut line, and all Maintainer decisions (`D1–D25`) live in [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) (`S0–S9`).
