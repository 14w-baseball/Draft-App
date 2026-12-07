# 14th Ward Baseball Draft App — v2 Architecture & Specification

> Synthesized from independent codebase reviews by Antigravity (`agy`) and Claude Code (`claude`), and validated against real 14th Ward Enrollment, Evaluation, Collated Player Details, and 12-team Draft Sheet workflows.
> This document is the shared source of truth for *what* v2 does. See [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) for the step-by-step build sequence (`S0–S9`).

## 1. Goals & Non-Negotiable Invariants

1. **Deterministic Draft Core:** All turn order, cumulative `Min-Max` math, tie-breaking, conflict detection, sibling auto-slotting, post-draft trade replay, and undo logic live in pure, unit-tested TypeScript (`src/v2/core/`). LLMs are **never** in the critical path of recording a pick.
2. **Database-Enforced Concurrency & Integrity:** No client-side race conditions, duplicate players, or double-filled board slots. Live picks are numbered `1, 2, 3…` and enforced create-only in Firestore Security Rules alongside `taken/{playerId}` and `slots/{round}-{teamId}` lock documents.
3. **Youth Data Privacy & PII Minimization:**
   * Player rosters contain minors' names, evaluations, notes, and `specialNeeds`. **No unauthenticated reads (`allow read: if true`) are permitted anywhere**, and auth requires `email_verified == true`.
   * Raw SportsConnect Enrollment CSV fields containing sensitive family PII (home street address, phone, parent email, payment/order fields, waivers, full DOB) are **stripped in-browser on upload** and never persisted to division player documents.
   * Never commit real player/family data as test fixtures; all tests use synthetic data.
4. **Survives Draft-Night Chaos:** Page refreshes, dropped Wi-Fi (Firestore offline cache + CSV/JSON export), and multiple admins viewing simultaneously all derive the exact same board from the same pick log.
5. **Simplicity & Modularity:** Keep the codebase nimble (~2,000 lines) across 4 one-way layers (`core` ← `data` ← `state` ← `ui`), with all critical draft logic in pure, 100%-tested TypeScript.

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
│               #   contracts.ts, useAuth.ts, useDraft.ts, useLeaguePrep.ts, useTryouts.ts
└── ui/         # Layer 4: Pure Presentation Components (ZERO Firebase imports)
                #   layout/, setup/, review/, tryouts/, board/, pool/, shared/
functions/      # Optional (S9): Isolated server-side AI sidecar
```

Dependency rule: `ui → state → data → core` (and `ui` may import pure types/helpers from `core`, never from `data` or `firebase`).

---

## 3. Firestore Data Model (One App, Two Layers)

One app serves all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`) with strict database-enforced isolation per division and a Super-Admin-only `league/` registry for cross-season player evaluation history:

```text
config/app                                        { activeSeasonId, superAdminEmails[] }

league/players/{playerId}                         Persistent league player identity (UUID, normalizedName, birthYear?, history)  // super_admin only
league/evalHistory/{evalId}                       Historical post-season & tryout evaluations ({ playerId, season, division, source, ratings, notes, at })  // super_admin only

divisions/{divisionId}                            DivisionConfig (season, division, scoringProfile, teams[], rounds, phase: 'setup'|'review'|'drafting', coachesCanView, tieBreakSeed, tieBreakMode, playersFrozenAt)
divisions/{divisionId}/members/{email}            { email, name, role: 'commissioner' | 'coach' | 'evaluator', teamId? }  // doc ID is lowercase email
divisions/{divisionId}/players/{playerId}         Player (UUID, normalized day enums, eval ratings, commishAdjustment?, overall, normalizedScore, projectedRound, siblingGroupId?, evalStatus, evalDate?, isPlayUpRequest?, frozen when phase === 'drafting')
divisions/{divisionId}/tryoutEvals/{evalId}       Per-evaluator 1-5 tryout scores (averaged into Player ratings before draft starts)
divisions/{divisionId}/roundSuggestions/{id}      Coach Review flags ({ playerId, suggestedRound, note?, coachEmail, status: 'open'|'resolved'|'dismissed', at })
divisions/{divisionId}/preDraft/{slotKey}         PreDraftPick ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by, at })
divisions/{divisionId}/picks/{n}                  LivePick ({ n, round, teamId, playerId, linkedAutoSlots?, by, at, conflictOverride? })  // n = "1","2","3"...
divisions/{divisionId}/taken/{playerId}           { playerId, source: 'pre_draft' | 'live' | 'sibling_auto', pickNumber?, slotKey? }
divisions/{divisionId}/slots/{slotKey}            { slotKey, round, teamId, source: 'pre_draft' | 'live' | 'sibling_auto', pickNumber? }
divisions/{divisionId}/tieBreaks/{key}            TieBreakResolution ({ key, round, groupKey, orderedTeamIds[], method, resolvedBy, resolvedAt })
divisions/{divisionId}/trades/{t}                 PostDraftTrade ({ t, slotA, playerA, teamA, slotB, playerB, teamB, reason?, by, at })  // t = "1","2"... after draft completes
```

### Key Integrity Guarantees
* **No stored `currentTurn`, `turnIndex`, `turnOrder`, or `complete` phase:** All turn state and draft completion (`phase: 'complete'`) are computed by `deriveDraft(...)`. Undoing the final pick immediately reopens `phase: 'drafting'` without an extra phase write.
* **Triple atomic lock on live picks (and linked siblings):** Writing live pick `n` atomically creates `picks/{n}`, `taken/{playerId}`, and `slots/{round}-{teamId}` (plus `taken` + `slots` for any linked sibling auto-slot) in one batch/transaction. Sequential create (`existsAfter(picks/{n-1})`) and last-pick-only undo (`!existsAfter(picks/{n+1})`) prevent concurrent overwrites and swap bypasses.
* **Atomic locks on pre-draft assignments:** Creating `preDraft/{slotKey}` verifies `players/{playerId}` exists and atomically creates `taken/{playerId}` and `slots/{slotKey}`. Deleting `players/{playerId}` is blocked while `taken/{playerId}` exists.
* **Frozen mid-draft & post-emergency-stop config:** Transitioning `review → drafting` updates only `phase` and requires `validateStartDraft(config, derived)`. Once live picks exist (`exists(picks/1)`), order-affecting fields (`teams`, `rounds`, `tieBreakSeed`, `tieBreakMode`, `scoringProfile`), `preDraft/`, `tieBreaks/`, `roundSuggestions/`, and player scores/adds/deletes remain frozen even after a `super_admin` emergency stop (`drafting → review`); only order-neutral metadata typos (`name`, `notes`, `specialNeeds`, availability/projections) and resuming `review → drafting` are permitted.

---

## 4. End-to-End Season Workflow & Draft Rules

### A. Preload, Enrollment & Tryouts
1. **Historical Eval Preload (`league/evalHistory`):** Prior-season eval sheets across all 4 divisions are preloaded once (and in future seasons populated natively via an optional End-of-Season Coach Eval form). Parser handles blank Col 0/1 with team carry-down, 2- and 3-row headers, spelling variants (`Aggresiveness`, `Unavaiable`), and trailing spaces.
2. **SportsConnect Enrollment Upload:** One league-wide CSV upload strips private family PII in-browser, filters active orders to `AA / AAA / Majors / Pony` via `Division Name`, auto-populates returning players (`enrolledDivision === lastEvalDivision` / *"No, my player is returning"*), and auto-generates **Tryout Lists by Date** (badging `Play-Up Requests`).
3. **Mobile, Offline-Safe Tryout Capture:** Evaluators score only kids who need tryouts (Station Mode or Whole-Player Mode, optional Blind Scoring, multi-evaluator averaging, CSV upload fallback). AA automatically hides Pitching & Catching stations.

### B. Per-Division Scoring & Ranking (`scoring.ts`)
1. **Per-Division Scoring Profiles:**
   * **AA:** `40% Hitting / 30% Fielding / 20% Throwing / 10% Baserunning / 0% Pitching` (`hasPitching: false`, `hasCatching: false`).
   * **AAA, Majors, Pony:** `30% Hitting / 20% Fielding / 10% Throwing / 10% Baserunning / 30% Pitching` (`hasPitching: true`, `hasCatching: true`).
2. **Pitching Status Rule:**
   * `"Pitched"` and `"Can Pitch, But Did Not Pitch"` use their rated `speedP` / `strikesP`.
   * `"Cannot Pitch"` (or `"No"`) always defaults pitching to `1`, ignoring any stray numbers in `speedP` / `strikesP`.
3. **New-to-Division Penalty:** `-1.0` applied to `overall` across all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`) when `newToDivision === true`.
4. **Transparent Commissioner Adjustment:** Moving a player to a target round (e.g., `R4 → R2` after Coach Review) stores an audited `commishAdjustment` so `effectiveRating = calculatedOverall + commishAdjustment`, keeping raw evaluation scores intact for future seasons.
5. **Min-Max Normalization & Projected Rounds:**
   * `normalizedScore` (`Min-Max`) = `(effectiveRating - min) / (max - min || 1)` (range `0.00–1.00`, #1 player = `1.00`).
   * Players rank descending by `effectiveRating` (tie-broken by name); `projectedRound = Math.floor(rankIndex / teams.length) + 1`.

### C. Delegated Prep & Coach Review
1. **Commissioner Review:** Each division's commissioner directly edits ratings, availability, sibling links, coach's kids (auto-suggested by coach last name + in-memory enrollment parent email), and uses 1-click **"Move to Round X"**.
2. **Coach Review:** When `coachesCanView` is enabled, coaches see the read-only **Player Details** list (showing `Projected Round`) and submit 2-tap **`Suggest Round`** flags (`R4 → R2` + 1-line note). Coaches see only their own flags; the commissioner triages the aggregated **Most-Flagged Players** inbox.

### D. Live Draft (`deriveDraft`), Siblings & Post-Draft Trades
1. **Phases:** Stored phases are `setup` → `review` → `drafting`. Derived phase adds `complete` whenever `config.phase === 'drafting'` and `isComplete === true`. Only Commissioners (and Super Admin) control the live board; Coaches view read-only.
2. **Exact Fair `Min-Max` Draft Order:**
   * **Round 1 entering score:** Sum of `normalizedScore` (`Min-Max`) across all **pre-draft** picks for that team.
   * **Round `r ≥ 2` entering score:** Sum of `normalizedScore` (`Min-Max`) across all picks (pre-draft + live + auto-slotted siblings) in **Rounds `1…r-1`** only (strictly apples-to-apples `r-1` vs. `r-1` players so multi-coach-kid teams are never penalized multiple rounds early).
   * Scores are rounded to integer basis points before comparison to eliminate IEEE-754 float drift. Lowest score picks first.
   * Board summary displays **Total `Min-Max`**, **Player Count**, and **Avg `Min-Max` (`Total / Count`)** per team (designed cleanly for up to 12 teams × 12 rounds and uneven final rounds).
3. **Pre-Draft & Sibling Slot Skipping:** Teams that already hold a pre-draft pick or auto-slotted sibling in Round `r` are excluded from Round `r`'s live turn order.
4. **Live Sibling Auto-Slotting:** Drafting a player with a linked sibling (`siblingGroupId`) automatically slots the sibling into their `projectedRound` on the same team (or nearest next open round if occupied/past). Undoing the triggering pick atomically releases the linked sibling too.
5. **Sequential Replay & Integrity Checks:** `deriveDraft` replays all picks in `n` order, never overwrites occupied slots, flags anomalies in `integrityIssues: string[]`, and blocks further picks via `validateLivePick` until resolved/undone.
6. **Tie-Breaking (Zero Skipped Teams):**
   * Every tied group expands into individual turns so no tied team is ever skipped.
   * **Mode `'seeded'` (default):** Deterministic hash of `${tieBreakSeed}:${round}:${teamId}` (ignores stored `tieBreaks`).
   * **Mode `'live_flip'` (optional):** Surfaces `pendingTie` on all connected screens until resolved in `tieBreaks/{key}` (enforced in rules to be an exact permutation before picks in that group are made). Reused if an undo returns to the exact same tie.
7. **Practice-Day Conflict Detection:** Normalized `DayOfWeek[]` (`MON`–`SUN`) exact intersection; conflict modal requires explicit commissioner confirmation and logs `conflictOverride: true`.
8. **Post-Draft Trades (`trades/{t}`):** Once the draft is complete, commissioners can execute append-only 1-for-1 player swaps (with conflict/balance/sibling preview and Undo Trade) without mutating immutable `picks/{1…N}`. Final CSV/JSON exports reflect all trades.

---

## 5. Security & Authentication

* **Single Real Auth Mechanism:** Firebase Auth (Google Sign-In + Email Sign-In Link) with `request.auth.token.email_verified == true` enforced in Firestore rules. No client-side `sessionStorage` email bypass.
* **Server-Enforced Roles:**
  * `super_admin`: listed in `config/app.superAdminEmails` (or custom claim `superAdmin == true`). Sole access to `league/`, creating/deleting divisions, assigning commissioners, and emergency `drafting → review` stop.
  * `commissioner`: listed in `divisions/{id}/members/{email}` with `role == 'commissioner'`. Runs their own division (`review → drafting`, coach management, review triage, picks, undo, trades). Cannot demote/remove commissioners.
  * `evaluator`: listed in `divisions/{id}/members/{email}` with `role == 'evaluator'`. Scoped strictly to submitting `tryoutEvals` during pre-draft; denied access to `specialNeeds`, `members`, and draft board.
  * `coach`: listed in `divisions/{id}/members/{email}` with `role == 'coach'`. Read-only on division once `coachesCanView == true` or `phase == 'drafting'`; may submit/edit only their own `roundSuggestions` during `review`.
  * Unauthenticated or unverified users: **denied everywhere**.

---

## 6. Optional Agentic Sidecar (S9 — Out of Critical Path)

All AI calls run in a small server-side function (`functions/`) so API keys never reach the browser. If AI is unavailable, every league and draft workflow runs normally.

1. **Smart Sheet / Paper-Photo Eval Mapper:** Maps unfamiliar column layouts or clipboard photos into typed `Player` / `Team` previews with commissioner confirmation.
2. **Coach-Flag Digest & Balance Auditor:** Summarizes multi-coach round suggestions, proposes optional skill edits, and audits roster parity/position scarcity.
3. **Live Read-Only Scouting Assistant:** Answers natural-language queries (*"Best available catcher who can practice Tuesday"*) with confirmation buttons calling standard `makePick`.

---

## 7. v2 Build Roadmap

The step-by-step build order, owners (Coder → Reviewer), dependencies, acceptance criteria, and open Maintainer decisions live in [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) (`S0–S9`).
