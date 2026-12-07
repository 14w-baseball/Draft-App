# 14th Ward Baseball Draft App — v2 Architecture & Specification

> Synthesized from independent codebase reviews and consensus design by Antigravity (`agy`), Claude Code (`claude`), and Maintainer (`M`), validated against real 14th Ward Enrollment, Evaluation, Collated Player Details, and 12-team Draft Sheet workflows.
> This document is the shared source of truth for *what* v2 does. See [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) for the step-by-step build sequence (`S0–S9`).

## 1. Goals & Non-Negotiable Invariants

1. **Deterministic Draft Core:** All turn order, `Min-Max` normalization, tie-breaking, conflict detection, sibling auto-slotting, post-draft trade replay, and undo logic live in pure, unit-tested TypeScript (`src/v2/core/`). LLMs are **never** in the critical path of recording a pick.
2. **Database-Enforced Concurrency & Integrity:** No client-side race conditions, duplicate players, or double-filled board slots. Live picks are numbered `1, 2, 3…` and enforced create-only in Firestore Security Rules alongside `taken/{playerId}` and `slots/{round}-{teamId}` lock documents.
3. **Youth Data Privacy, PII Minimization & 2-Year Retention (D14, D15):**
   * Player rosters contain minors' names, evaluations, notes, and `specialNeeds`. **No unauthenticated reads (`allow read: if true`) are permitted anywhere**, and auth requires `email_verified == true`.
   * **Coaches see `specialNeeds`** (D14) via `players/` once `coachesCanView` is on or drafting is live.
   * **Evaluator-only volunteers** read **only** a minimal `tryoutRoster/{playerId}` projection (`playerId`, `name`, `division`, `evalDate`, `isPlayUpRequest`) and have **zero read access** to `players/` (never seeing `specialNeeds`, notes, or prior scores).
   * Raw SportsConnect Enrollment CSV fields containing sensitive family PII (home street address, phone, parent email, payment/order fields, waivers, full DOB) are **stripped in-browser on upload** and never persisted to division player documents.
   * **2-Year Data Retention (D15):** Stamp `expireAt` (`seasonEnd + 2 years`, Firestore Timestamp) on `league/players`, `league/evalHistory`, and all division collections (`players`, `tryoutRoster`, `tryoutEvals`, `roundSuggestions`, `seasonEvals`, `preDraft`, `picks`, `taken`, `slots`, `tieBreaks`, `trades`), enforced automatically via Firestore TTL policies.
   * Never commit real player/family data as test fixtures; all tests use synthetic data.
4. **Survives Draft-Night Chaos:** Page refreshes, dropped Wi-Fi (Firestore offline cache + CSV/JSON export), and multiple admins viewing simultaneously all derive the exact same board from the same pick log.
5. **Modular & Nimble:** Keep the codebase clean, readable, and strictly decoupled across 4 one-way layers (`core` ← `data` ← `state` ← `ui`), with all critical draft logic in pure, 100%-tested TypeScript.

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

One app serves all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`) with strict database-enforced isolation per division and a Super-Admin-only `league/` registry for cross-season player evaluation history. Every data document includes `expireAt` (`seasonEnd + 2 years`, D15) for automated Firestore TTL cleanup:

```text
config/app                                        { activeSeasonId, superAdminEmails[] }

league/players/{playerId}                         Persistent league player identity (UUID, normalizedName, birthYear?, history, expireAt)  // super_admin only
league/evalHistory/{evalId}                       Historical post-season & tryout evaluations ({ playerId, season, division, source, ratings, notes, at, expireAt })  // super_admin only

divisions/{divisionId}                            DivisionConfig (season, division, scoringProfile, teams[], rounds, phase: 'setup'|'review'|'drafting', coachesCanView, tradesOpen, tieBreakSeed, tieBreakMode, playersFrozenAt, expireAt)
divisions/{divisionId}/members/{email}            { email, name, roles: ('commissioner' | 'coach' | 'evaluator')[], teamId? }  // doc ID is lowercase email; supports multi-role e.g. ['coach', 'evaluator'] (D16)
divisions/{divisionId}/players/{playerId}         Player (UUID, normalized day enums, raw eval ratings [null when unrated], commishAdjustment?, adjustmentReason?, adjustmentBy?, siblingGroupId?, evalStatus, evalDate?, isPlayUpRequest?, scoreSource?, notes, specialNeeds, expireAt; frozen at Start Draft)
divisions/{divisionId}/tryoutRoster/{playerId}    Minimal evaluator-readable projection ({ playerId, name, division, evalDate, isPlayUpRequest, expireAt })  // ZERO specialNeeds/notes/scores
divisions/{divisionId}/tryoutEvals/{evalId}       Per-evaluator or manual commissioner/admin 1-5 scores ({ playerId, scores, notes, source: 'tryout' | 'make_up_tryout' | 'paper_sheet' | 'prior_season_eval', enteredBy, enteredByRole, at, expireAt })
divisions/{divisionId}/roundSuggestions/{id}      Coach Review flags ({ playerId, suggestedRound, note?, coachEmail, status: 'open'|'resolved'|'dismissed', at, expireAt })
divisions/{divisionId}/seasonEvals/{playerId}     End-of-season coach evals (coach writes only for players on their own `teamId`; super_admin promotes to `league/evalHistory`; expireAt)
divisions/{divisionId}/preDraft/{slotKey}         PreDraftPick ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by, at, expireAt })
divisions/{divisionId}/picks/{n}                  LivePick ({ n, round, teamId, playerId, linkedAutoSlots?, by, at, conflictOverride?, expireAt })  // n = "1","2","3"...; linkedAutoSlots max length 2
divisions/{divisionId}/taken/{playerId}           { playerId, source: 'pre_draft' | 'live' | 'sibling_auto', pickNumber?, slotKey?, expireAt }
divisions/{divisionId}/slots/{slotKey}            { slotKey, round, teamId, source: 'pre_draft' | 'live' | 'sibling_auto', pickNumber?, expireAt }
divisions/{divisionId}/tieBreaks/{key}            TieBreakResolution ({ key, round, groupKey, orderedTeamIds[], method, resolvedBy, resolvedAt, expireAt })
divisions/{divisionId}/trades/{t}                 PostDraftTrade ({ t, slotA, playerA, teamA, slotB, playerB, teamB, reason?, by, at, expireAt })  // t = "1","2"... only while tradesOpen == true
```

### Key Integrity Guarantees
* **No stored `currentTurn`, `turnIndex`, `turnOrder`, or `complete` phase:** All turn state and draft completion (`phase: 'complete'`) are computed by `deriveDraft(...)`. Undoing the final pick immediately reopens `phase: 'drafting'` without an extra phase write.
* **Dynamic `Min-Max` & full-pool `projectedRound` (unadjusted range, clamped to `[0, 1]`):**
  * `deriveDraft` (via `scoring.ts`) **always computes** `rawOverall`, `effectiveRating = rawOverall + (commishAdjustment ?? 0)`, `normalizedScore` (`Min-Max`), and `fullPoolProjectedRound` over the **full current division pool** (never over the shrinking remaining pool, and never trusting stale stored copies on player docs).
  * **Normalization range (D11, D13):** Pool `rawMin` and `rawMax` are computed from finite **unadjusted (`rawOverall`)** ratings (players with `rawOverall === null` are excluded from `rawMin`/`rawMax` and keep `normalizedScore = null` so unscored registrants never produce `NaN`). Each rated player's `normalizedScore = clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`. Moving or dragging one player never shifts any other player's `Min-Max` score!
  * Ratings freeze when the draft starts (`playersFrozenAt`), so `normalizedScore` and `fullPoolProjectedRound` never shift during live drafting.
* **Triple atomic lock on live picks & bidirectional sibling lock chain (≤ 8 reads per operation):**
  * Writing live pick `n` atomically creates `picks/{n}`, `taken/{playerId}`, and `slots/{round}-{teamId}` (plus `taken` + `slots` for up to 2 `linkedAutoSlots` siblings).
  * **Bidirectional read-budget safe lock chain (≤ 10 reads per op, ≤ 20 per batch):**
    * **On create:** `picks/{n}` checks its own `taken`/`slots`, `picks/{n-1}` (`existsAfter`), `divisions/{id}` (`tradesOpen == false`), `members/{email}`, `config/app` (6 reads), plus `linkedAutoSlots.size() <= 2`, and for each entry `i` verifies `round > pick.round && round <= division.rounds`, `teamId == pick.teamId`, `slotKey == string(round) + '-' + teamId`, and `existsAfter(taken/{entry.playerId})` with `source == 'sibling_auto' && pickNumber == n && slotKey == entry.slotKey` (+1 cached doc read per sibling = **8 reads max**). Each `sibling_auto` `taken/{sibId}` verifies the matching entry in `getAfter(picks/{n}).data.linkedAutoSlots` **and** requires `existsAfter(slots/{slotKey})` with `source == 'sibling_auto' && pickNumber == n`. Each `sibling_auto` `slots/{sibSlot}` verifies the matching entry in `getAfter(picks/{n}).data.linkedAutoSlots`. Leaving out *any* lock doc causes the batch to fail.
    * **On delete (undo):** `picks/{n}` checks `!existsAfter(picks/{n+1})`, `!existsAfter` on its own `taken` + `slots`, and `!existsAfter(taken/{entry.playerId})` for each `linkedAutoSlots` entry (**8 reads max**). Each `sibling_auto` `taken/{sibId}` delete requires `!existsAfter(picks/{n}) && !existsAfter(slots/{slotKey})`, and each `sibling_auto` `slots/{sibSlot}` delete requires `!existsAfter(picks/{n})`. Deleting `picks/{n}` therefore forces deletion of every sibling `taken` and `slots` lock with zero orphaned locks.
  * Sequential create (`existsAfter(picks/{n-1})`) and last-pick-only undo (`!existsAfter(picks/{n+1})`) prevent concurrent overwrites and swap bypasses.
* **Mutual exclusion between live picks and post-draft trades (`tradesOpen`):**
  * `tradesOpen` starts `false`. Opening trades (`setTradesOpen(true)`) runs inside a **Firestore transaction** that re-reads `picks/{lastN}` and verifies `derived.isComplete === true` (so a stale screen racing with another admin's undo retries and fails cleanly).
  * In Firestore rules, **`picks/{n}` create and delete require `divisionDoc(id).tradesOpen == false`**; **`trades/{t}` create and delete require `divisionDoc(id).phase == 'drafting' && divisionDoc(id).tradesOpen == true`** (with sequential `existsAfter(trades/{t-1})` on create and `!existsAfter(trades/{t+1})` on undo); and **closing trades (`tradesOpen: false`) requires `!exists(trades/1)`** (all trades undone first). Together these inductively guarantee `!exists(trades/1)` whenever `tradesOpen == false`, preventing any pick/trade interleaving without an extra `trades/1` read on every pick.
  * **Accepted trade-off:** Because dynamic sibling auto-slots vary the final pick count `N`, Firestore rules cannot directly compute `derived.isComplete` when `tradesOpen` is toggled to `true`. Enforcing completion before opening trades relies on the trusted commissioner client transaction (`setTradesOpen`); any premature trade remains fully reversible via undo before closing trades.
* **Atomic locks on pre-draft assignments:** Creating `preDraft/{slotKey}` verifies `players/{playerId}` exists and atomically creates `taken/{playerId}` and `slots/{slotKey}`. Deleting `players/{playerId}` is blocked while `taken/{playerId}` exists.
* **Frozen mid-draft & post-emergency-stop config:**
  * Transitioning `review → drafting` updates **only `phase`** and requires `validateStartDraft(config, derived)` (callable by division commissioner or super admin, D10).
  * Once live picks exist (`exists(picks/1)`), order-affecting division fields (`teams`, `rounds`, `tieBreakSeed`, `tieBreakMode`, `scoringProfile`), `preDraft/`, `roundSuggestions/`, and player scores/adds/deletes remain frozen even after a `super_admin` emergency stop (`drafting → review`).
  * **Tie-breaks while live picks exist:** Existing `tieBreaks/` are immutable and cannot be deleted while live picks exist (except D1 if approved: `super_admin` may delete an unpicked `tieBreaks/{key}` during `drafting`); **new** `tieBreaks/` remain create-only during `drafting` in `live_flip` mode.
  * **Post-emergency-stop player metadata edits:** Only these exact 7 order-neutral fields on `players/{playerId}` may be updated during an emergency stop: `['name', 'notes', 'specialNeeds', 'unavailableDays', 'availabilityRaw', 'potentialFieldPosition', 'potentialDraftPick']`. Because rating ties are broken by immutable **`player.id`** (never `name`), none of these 7 fields can alter `effectiveRating`, `Min-Max`, or `fullPoolProjectedRound`.

---

## 4. End-to-End Season Workflow & Draft Rules

### A. Preload, Enrollment & Tryouts
1. **Historical Eval Preload (`league/evalHistory`):** Prior-season eval sheets across all 4 divisions are preloaded once by `super_admin` (and in future seasons promoted by `super_admin` from each division's `seasonEvals/`). Parser handles blank Col 0/1 with team carry-down, 2- and 3-row headers, spelling variants (`Aggresiveness`, `Unavaiable`), and trailing spaces.
2. **SportsConnect Enrollment Upload:** One league-wide CSV upload strips private family PII in-browser, filters active orders to `AA / AAA / Majors / Pony` via `Division Name`, auto-populates returning players (`enrolledDivision === lastEvalDivision` / *"No, my player is returning"*), and auto-generates **Tryout Lists by Date** (badging `Play-Up Requests`) plus minimal `tryoutRoster/{playerId}` projections for evaluators.
3. **Mobile, Offline-Safe Tryout Capture (`S5b`):**
   * **Player-first flow (`names → skill → score`):** Opens on searchable player names (no bib numbers needed) with tags (`New to league` / `Move-up from AA` / `Play-up request`) and progress (`"3 of 7 skills"`). Tapping a child shows their skills with completion status; picking a skill opens 1–5 scoring with **`Save · pick next skill`** or **`Save & next player`**. An *"all skills on one screen"* mode stays available as an option.
   * **Pitching asks status first:** Selecting `"Cannot Pitch"` hides Speed/Strikes ratings.
   * **Unrated skills stay blank (`null`), never `1`:** Prevents `AA → AAA` move-ups (whose prior AA evals have no pitching) from silently scoring `1` on a 30% component; they are flagged **`Needs pitching eval`** instead.
   * **Coaches & neutral volunteers can score any child at tryouts (D16):** Multi-role members (`roles: ['coach', 'evaluator']`) and evaluator-only volunteers score across the division's tryout list. Blind scoring hides prior scores at the DB level (`tryoutRoster/` omits scores); evaluators read only their **own** `tryoutEvals`.
   * **Deliberate "Apply Tryout Scores" step (S5):** Commissioner reviews per-skill averages, evaluator counts, and skills where evaluators differ by `≥ 2`, then clicks **`Apply N players' scores`** or **`Review flagged`**. Raw per-evaluator scores are preserved.
   * **Manual entry of missing scores (D12):** Both division commissioners and super admins can enter missing scores via **`Enter scores ›`** (with `source`: `'make_up_tryout' | 'paper_sheet' | 'prior_season_eval'`, note, and `enteredBy == userEmail()`), saved side-by-side with evaluator scores without overwriting; paper CSV upload remains available for bulk import. All eval writes lock at Start Draft.

### B. Per-Division Scoring & Ranking (`scoring.ts`)
1. **Per-Division Scoring Profiles:**
   * **AA:** `40% Hitting / 30% Fielding / 20% Throwing / 10% Baserunning / 0% Pitching` (`hasPitching: false`, `hasCatching: false`).
   * **AAA, Majors, Pony:** `30% Hitting / 20% Fielding / 10% Throwing / 10% Baserunning / 30% Pitching` (`hasPitching: true`, `hasCatching: true`).
2. **Pitching Status & Unrated (`null`) Handling:**
   * `"Pitched"` and `"Can Pitch, But Did Not Pitch"` use their rated `speedP` / `strikesP`.
   * `"Cannot Pitch"` (or `"No"`) always defaults pitching to `1`, ignoring any stray numbers in `speedP` / `strikesP`.
   * **Unrated (`null`) pitching on AAA+ divisions:** Never defaults to `1` and never produces `NaN`. During `setup`/`review` preview, the player is flagged `needsPitchingEval: true` and their preview `rawOverall` re-weights proportionally across the rated non-pitching skills (for AAA+, `hitting * (0.30/0.70) + fielding * (0.20/0.70) + throwing * (0.10/0.70) + baserunning * (0.10/0.70)` minus `newToDivisionPenalty`). If *all* skills are `null` (brand-new registrant before tryouts), `rawOverall = null` and `normalizedScore = null` (excluded from `rawMin`/`rawMax` so unscored players never poison pool normalization).
   * **Hard Start-Draft gate (`validateStartDraft`):** `validateStartDraft` **blocks starting the draft** while any player in the division has `needsPitchingEval === true` or `rawOverall === null`. The commissioner must enter a score (via tryout scores or manual missing-score entry) or mark `"Cannot Pitch"` before `review → drafting` is permitted—guaranteeing every player has a finite, commissioner-approved `rawOverall` and `Min-Max` on draft night.
3. **New-to-Division Penalty:** `-1.0` applied to `rawOverall` across all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`) when `newToDivision === true`.
4. **Transparent Commissioner Adjustments & Drag-to-Rerank (D11, D13):**
   * Commissioners can re-rank Player Details by **drag-and-drop** (plus `▲`/`▼` keyboard buttons) OR **1-click "Move to Round X"**.
   * Dropping a player between two neighbors sets `commishAdjustment` so `effectiveRating` lands at the midpoint of the neighbors' effective ratings; raw eval scores **never** change.
   * Moves crossing a round boundary show a badge (e.g., `R1 ← R2`), record `adjustmentBy` + `adjustmentReason`, and support **Undo** (clears adjustment).
   * `effectiveRating` drives rank, `fullPoolProjectedRound`, `Min-Max`, and live draft order (D11).
5. **Derived `Min-Max` & Full-Pool Projected Rounds:**
   * Computed dynamically over the full division pool:
     * `rawMin` / `rawMax` taken from finite **unadjusted `rawOverall`** across all rated division players (unscored `rawOverall === null` players excluded and keep `normalizedScore = null`).
     * `normalizedScore` (`Min-Max`) = `clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`.
     * Full-pool rank sorts descending by `effectiveRating`, tie-broken deterministically by immutable **`player.id`** (so renaming a player during an emergency stop never shifts any round boundary).
     * `fullPoolProjectedRound = Math.floor(fullPoolRankIndex / teams.length) + 1`.

### C. Delegated Prep, Coach Review & Guided Start Draft
1. **Player Details & Commissioner Review:** Sorted by `effectiveRating` and grouped by projected round. Shows tag (`returning / move-up / new / sibling * / coach's kid → team, round`), projected round, Overall (adjusted with `raw · ±adj` beneath), `Min-Max`, 5 skill averages, catcher, unavailable days, score source, and coach flags. Filters: pitchers / catchers / new to division / siblings / coach flags / missing scores.
2. **Coach Review:** When `coachesCanView` is enabled, coaches see the read-only **Player Details** list (including `specialNeeds`, D14) and submit 2-tap **`Suggest Round`** flags (`R4 → R2` + 1-line note). Coaches see only their own flags; the commissioner triages the aggregated **Most-Flagged Players** inbox.
3. **Guided "Get Ready to Draft" Checklist:** One checklist between Player Details and the live board (`teams ✓ → coaches ✓ → tryout scores applied & all pitching/unscored flags resolved ✓ → coach's kids confirmed ✓ → coach review closed ✓ → Start Draft`), with rounds defaulting to `⌈players ÷ teams⌉` and `validateStartDraft` driving disabled reasons (including blocking on any unresolved `needsPitchingEval` or `rawOverall === null`). Callable by either division commissioner or super admin (D10).

### D. Live Draft (`deriveDraft`), Siblings & Post-Draft Trades
1. **Phases:** Stored phases are `setup` → `review` → `drafting`. Derived phase adds `complete` whenever `config.phase === 'drafting'` and `isComplete === true`. Only Commissioners (and Super Admin) control the live board; Coaches view read-only.
2. **Exact Fair `Min-Max` Draft Order:**
   * **Round 1 entering score:** Sum of derived `normalizedScore` (`Min-Max`) across all **pre-draft** picks for that team.
   * **Round `r ≥ 2` entering score:** Sum of derived `normalizedScore` (`Min-Max`) across all picks (pre-draft + live + auto-slotted siblings) in **Rounds `1…r-1`** only (strictly apples-to-apples `r-1` vs. `r-1` players so multi-coach-kid teams are never penalized multiple rounds early).
   * Scores are rounded to integer basis points before comparison to eliminate IEEE-754 float drift. Lowest score picks first.
   * Board summary displays **Total `Min-Max`**, **Player Count**, and **Avg `Min-Max` (`Total / Count`)** per team (designed cleanly for up to 12 teams × 12 rounds and uneven final rounds).
3. **Pre-Draft & Sibling Slot Skipping:** Teams that already hold a pre-draft pick or auto-slotted sibling in Round `r` are excluded from Round `r`'s live turn order.
4. **Live Sibling Auto-Slotting (Unambiguous & Deadlock-Free):**
   * Triggered when drafting a player whose `siblingGroupId` matches other undrafted players in the division.
   * **Already-taken siblings:** Any sibling already in `takenPlayerIds` (e.g., pre-drafted as a coach's kid or already drafted) is **skipped** (never causes a lock collision).
   * **Target round selection:** Uses the sibling's **full-pool `fullPoolProjectedRound`** (frozen over the entire division pool, *never* the relative remaining-pool index):
     1. If `target = fullPoolProjectedRound > currentRound` and slot `(target, teamId)` is open → place at `target`.
     2. Else search forward (`Math.max(target, currentRound + 1) .. config.rounds`) for the nearest open slot on `teamId`.
     3. Else search backward (`Math.min(target - 1, config.rounds) .. currentRound + 1`, staying strictly in future rounds `> currentRound`) for the nearest open slot on `teamId`.
     4. **No open future round left on `teamId` (e.g., final round / uneven last round):** Do **not** deadlock the draft! Allow the pick with `linkedAutoSlots = []` and surface a prominent warning (*"No open future round on Team X for linked Sibling B; Sibling B remains in the pool—resolve via Post-Draft Trade if needed"*), so `isComplete` is always reachable.
   * **Cap:** Maximum **2** `linkedAutoSlots` per single live pick (covers twins and triplets); sibling lock docs verify back against `getAfter(picks/{pickNumber})` so every Firestore operation stays ≤ 10 reads.
   * **Undo:** Undoing the triggering live pick atomically deletes the sibling `taken` and `slots` locks too.
5. **Sequential Replay & Integrity Checks:** `deriveDraft` replays all picks (including `linkedAutoSlots`) in `n` order, never overwrites occupied slots, flags anomalies in `integrityIssues: string[]`, and blocks further picks via `validateLivePick` until resolved/undone.
6. **Tie-Breaking (Zero Skipped Teams):**
   * Every tied group expands into individual turns so no tied team is ever skipped.
   * **Mode `'seeded'` (default):** Deterministic hash of `${tieBreakSeed}:${round}:${teamId}` (ignores stored `tieBreaks`).
   * **Mode `'live_flip'` (optional):** Surfaces `pendingTie` on all connected screens until resolved in `tieBreaks/{key}` (enforced in rules to be an exact permutation before picks in that group are made). Reused if an undo returns to the exact same tie.
7. **Practice-Day Conflict Detection:** Normalized `DayOfWeek[]` (`MON`–`SUN`) exact intersection; conflict modal requires explicit commissioner confirmation and logs `conflictOverride: true`.
8. **Post-Draft Trades (`trades/{t}`):** Once the draft is complete and the commissioner opens post-draft trades (`tradesOpen: true` via transaction), commissioners can execute sequential append-only 1-for-1 player swaps (with conflict/balance/sibling preview and Undo Trade) without mutating immutable `picks/{1…N}`. Final CSV/JSON exports reflect all trades.

---

## 5. Security & Authentication

* **Single Real Auth Mechanism:** Firebase Auth (Google Sign-In + Email Sign-In Link) with `request.auth.token.email_verified == true` enforced in Firestore rules. No client-side `sessionStorage` email bypass.
* **Server-Enforced Multi-Role Membership (`roles: MemberRole[]`, D16):**
  * `super_admin`: listed in `config/app.superAdminEmails` (or custom claim `superAdmin == true`). Sole access to `league/`, creating/deleting divisions, assigning commissioners, promoting `seasonEvals/` to `league/evalHistory`, and emergency `drafting → review` stop.
  * `commissioner`: `'commissioner' in member.roles`. Runs their own division (`review → drafting`, coach/evaluator management, manual missing-score entry, review triage, picks, undo, post-draft trades, writing `tryoutRoster/`). Cannot demote/remove commissioners.
  * `coach`: `'coach' in member.roles`. Read-only on division (including `specialNeeds`, D14) once `coachesCanView == true` or `phase == 'drafting'`; may create/edit/delete only their own `roundSuggestions` during `review`, and may submit end-of-season `seasonEvals` only for players on their own `teamId`.
  * `evaluator`: `'evaluator' in member.roles` (can be held alone for neutral volunteers, or combined with `'coach'` as `['coach', 'evaluator']` per D16). Anyone holding **only** `'evaluator'` can read **only** `tryoutRoster/{playerId}` and read/write **only their own** `tryoutEvals/{evalId}` during `setup`/`review` before live picks exist—strictly denied access to `players/` (and `specialNeeds`), `members/`, `preDraft/`, `picks/`, and `trades/`.
  * Unauthenticated or unverified users: **denied everywhere**.

---

## 6. Optional Agentic Sidecar (S9 — Out of Critical Path)

All AI calls run in a small server-side function (`functions/`) so API keys never reach the browser. If AI is unavailable, every league and draft workflow runs normally.

1. **Smart Sheet / Paper-Photo Eval Mapper:** Maps unfamiliar column layouts or clipboard photos into typed `Player` / `Team` previews with commissioner confirmation.
2. **Coach-Flag Digest & Balance Auditor:** Summarizes multi-coach round suggestions, proposes optional skill edits, and audits roster parity/position scarcity.
3. **Live Read-Only Scouting Assistant:** Answers natural-language queries (*"Best available catcher who can practice Tuesday"*) with confirmation buttons calling standard `makePick`.

---

## 7. v2 Build Roadmap

The step-by-step build order, Spring Draft MVP vs. Phase 2 cut line, owners (Coder → Reviewer), dependencies, acceptance criteria, and recorded Maintainer decisions live in [`docs/BUILD_PLAN.md`](BUILD_PLAN.md) (`S0–S9`).
