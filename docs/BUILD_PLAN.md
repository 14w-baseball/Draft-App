# 14th Ward Baseball — Comprehensive v2 Build Plan (S0–S9)

> **Status:** PROPOSAL FOR CONSENSUS (`agent:agy` → Claude Code analysis & cross-review → Maintainer `M` sign-off).
> This plan builds directly on Claude Code's `S1–S9` structure from PR #4 and folds in the full end-to-end league workflow discovered from real 14th Ward Enrollment, Evaluation, Collated Player Details, and 12-team Draft Sheet data.
>
> [`docs/SPEC.md`](SPEC.md) is the source of truth for *what* the app does and every domain rule.
> This document defines *who builds what, in what order, what runs in parallel, and how we pilot safely with AAA before rolling out all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`).*

---

## 1. End-to-End Scope: From Enrollment to Final Rosters

Instead of maintaining 4–5 disconnected Google Sheets and asking the Admin to manually copy-paste feedback for 4 commissioners and ~40 coaches, v2 automates the entire seasonal loop in **one app** with **two cleanly separated layers**:

```text
  [1. Preloaded Prior Evals (All 4 Divs)]    [2. SportsConnect Enrollment CSV]
             (league/evalHistory)             (PII stripped in browser on upload)
                       \                                   /
                        ▼                                 ▼
              ┌───────────────────────────────────────────────────────┐
              │   AUTOMATED SEASON ROSTER BUILDER (Per Division)      │
              │  • Routes enrolled kids via `Division Name` column    │
              │  • Returning players auto-populated from league/      │
              │  • New / Move-up / Play-up kids -> Tryout List by date│
              │  • Mobile offline-safe Tryout Capture (or CSV backup) │
              └──────────────────────────┬────────────────────────────┘
                                         ▼
              ┌───────────────────────────────────────────────────────┐
              │   DELEGATED PREP & COACH REVIEW (Per Division)        │
              │  • Auto-ranks using division weights + Min-Max (0–1)  │
              │  • Commish edits directly + 1-click "Move to Round X" │
              │  • Coaches view Player Details -> 2-tap Suggest Round │
              │  • Coach's kids auto-placed in Pre-Draft              │
              └──────────────────────────┬────────────────────────────┘
                                         ▼
              ┌───────────────────────────────────────────────────────┐
              │   LIVE DRAFT, SIBLINGS & POST-DRAFT TRADES            │
              │  • Commissioner runs board; coaches watch read-only   │
              │  • R1 = Pre-Draft Min-Max; R2+ = SUM(R1..r-1 Min-Max) │
              │  • Practice-day conflict flag + logged override       │
              │  • Live sibling auto-slotting (tied to Undo)          │
              │  • Post-draft 1-for-1 trades + CSV/JSON roster export │
              └───────────────────────────────────────────────────────┘
```

### Rollout Strategy: Architect for 4, Pilot with **AAA** First
* The architecture supports all 4 isolated division workspaces (`AA`, `AAA`, `Majors`, `Pony`) from Day 1—division differences (`AA` `40/30/20/10` vs. `AAA/Majors/Pony` `30/20/10/10/30`) are driven by a single `DivisionScoringProfile` config.
* We pilot end-to-end with **AAA** first (S8), because AAA stresses the hardest real-world handoff (`AA → AAA` move-ups where prior AA evals lack pitching/catching, plus full 12-team × 12-round scale). Once AAA is rock-solid, activating `AA`, `Majors`, and `Pony` requires zero new code.

---

## 2. Where We Are (S0: Foundation — Done)

| Merged PR | Owner → Reviewer | What It Delivered |
| :--- | :--- | :--- |
| **#1** | `agent:agy` → Claude | `SPEC.md`, `AGENTS.md`, pure `src/v2/core/*` (`deriveDraft`, `validateLivePick`, `validateStartDraft`, `scoring`, `days`, 28 Vitest tests), `firestore.v2.rules`, CI `verify` |
| **#2** | `agent:claude` → M | Claude Code GitHub Action (automatic PR review + `@claude` via OIDC workload identity) |
| **#3** | `agent:claude` → agy | Fork PR guard, cross-review routing, `agent:*` / `needs:m` / `*:approved` labels, PR template |

`main` is protected (PR + `verify` required). The live app on `main` remains untouched v1 until **S6 (Cutover)**.

---

## 3. Step-by-Step Build Roadmap (S1–S9)

| Step | What | Coder → Reviewer | Depends On | Target Value |
| :--- | :--- | :--- | :--- | :--- |
| **S1** | CI follow-ups from #3 (`agy:approved` stale clear + REST label add) | `claude` → `agy` | — | Clean symmetric cross-review automation |
| **S1b** | **Core Engine & Rules Alignment** *(critical before S2!)*: per-division scoring (`AA` vs `AAA/Majors/Pony`), `"Cannot Pitch"` fix, `Min-Max` R1 + `R1…r-1` R2+ order, `commishAdjustment`, sibling auto-slot, post-draft `trades/{t}`, `roundSuggestions`, `league/` rules | `agy` → `claude` | Plan merged | Locks final math & Firestore rules BEFORE emulator tests & data layer are written |
| **S2** | Firebase wiring, real Auth, `src/v2/data/*`, **Firestore rules emulator test suite in CI** | `claude` → `agy` | **S1b** | Database-verified concurrency, privacy, transactions, and offline persistence |
| **S3** | Contract-first state hooks (`useAuth`, `useDraft`, `useLeagueEvals`, `useReviewQueue`), pure CSV/JSON export, and in-memory mock hooks | `claude` → `agy` | **S2** | Clean React interface + mock hooks unblocking parallel UI work |
| **S4** | **Draft-Night UI** (`src/v2/ui/`): 1-click login, 12-team × 12-round board, On-The-Clock/On-Deck bar, readable Player Pool (adapts to AA vs AAA+), conflict override modal, sibling auto-slot preview, Undo, TV/Projector mode, Post-Draft Trades | `agy` → `claude` | S3 contract | Complete, projector-ready live draft room |
| **S5** | **Automated Prep, Enrollment Collator & Review UI**: prior-eval preloader, SportsConnect Enrollment CSV uploader (strips family PII, routes 4 divisions, builds Tryout Lists by date + `Play-Up` badges), Commish direct edit + 1-click "Move to Round X", Coach read-only Player Details + 2-tap `Suggest Round`, coach's kid auto-suggest, `Start Draft` | `agy` → `claude` | S3 contract, S4 shell | Eliminates manual VLOOKUP sheets & email/text feedback loops |
| **S5b** | **Mobile Offline-Safe Tryout Capture & End-of-Season Eval Form** (Station Mode + Whole-Player Mode, optional Blind Scoring, multi-evaluator averaging, CSV backup) | `agy` → `claude` | S3 contract, S5 data | Eliminates paper-to-Sheets data entry on tryout day & makes Year 2 self-feeding |
| **S6** | **Cutover**: promote `src/v2/*` → `src/*`, `firestore.v2.rules` → `firestore.rules`, archive v1 export, delete v1 code & unused deps | `claude` → `agy` | S4, S5 *(S5b optional before or right after cutover)* | Clean ~2,000-line production v2 app |
| **S7** | **Deploy, Environments & Ops Runbook**: dev + prod Firebase Hosting, manual OIDC deploy workflow, seed `superAdminEmails`, scheduled backups, `docs/RUNBOOK.md` | `claude` → `agy`, with `M` | S2 (dev), S6 (prod) | Safe repeatable deployments & draft-night playbook |
| **S8** | **AAA Pilot Dress Rehearsal**: preload Fall AA+AAA evals, upload real Enrollment CSV, mock tryout + mock 12-team draft (2 commish devices + coach phones), post-draft trade, offline/refresh/race drills, export & restore → then activate AA, Majors, Pony | `M` + both agents | S6, S7 | Battle-tested before live draft night |
| **S9** | *(Optional)* **Server-Side AI Sidecar (`functions/`)**: messy column/nickname mapper, coach-flag digest & skill-nudge suggestions, balance auditor, read-only live scouting assistant | `agy` → `claude` | S8 | Extra volunteer polish, zero draft-night risk |

```text
S1 ────────────────────────────────────────────────────────────────────┐
S1b ──► S2 ──► S3 ──► S4 (Draft UI) ──► S5 (Prep/Import) ──► S6 ──► S7(prod) ──► S8 (AAA Pilot) ──► S9 (AI)
        │      └─ contract + mock ──► S4 / S5 / S5b can start early   ▲
        └──► S7(dev)                                     S5b (Tryouts)┘
```

---

## 4. Detailed Step Specifications & Acceptance Criteria

### S1: CI Follow-Ups (`claude` → `agy`)
* **Branch:** `claude/s1-ci-approval-labels`
* **Scope:**
  * Clear stale `agy:approved` on `synchronize` for `agent:claude` / `claude/*` PRs (mirroring `claude:approved` clearing).
  * In `claude-review.yml`, replace `gh pr edit` with the REST endpoint (`gh api -X POST "repos/.../issues/$PR/labels" -f 'labels[]=claude:approved'`) and tighten `--allowedTools` accordingly.
* **Done when:**
  * [ ] Push to a `claude/*` PR clears `agy:approved`.
  * [ ] Clean Claude review applies `claude:approved` via REST without `Bash(gh pr edit:*)`.

---

### S1b: Core Engine & Security Rules Alignment (`agy` → `claude`)
* **Branch:** `agy/s1b-core-rules-alignment`
* **Why before S2:** S2 builds the Firestore emulator test suite and transaction layer directly against `src/v2/core/` and `firestore.v2.rules`. Landing these confirmed domain rules first avoids rewriting S2's tests and transactions twice.
* **Scope:**
  1. **Per-Division Scoring & Dynamic Min-Max (`src/v2/core/scoring.ts`, `types.ts`):**
     * Add `DivisionScoringProfile` (`AA`: `0.40/0.30/0.20/0.10/0.00`, `hasPitching: false`, `hasCatching: false`, `newToDivisionPenalty: 1`; `AAA/Majors/Pony`: `0.30/0.20/0.10/0.10/0.30`, `hasPitching: true`, `hasCatching: true`, `newToDivisionPenalty: 1`).
     * Fix `"Cannot Pitch"` bug: `"Pitched"` and `"Can Pitch, But Did Not Pitch"` use rated `speedP`/`strikesP`; `"Cannot Pitch"` / `"No"` always defaults pitching to `1`.
     * Support transparent `commishAdjustment` (`effectiveRating = calculateOverall(...) + commishAdjustment`) and pure helper `computeAdjustmentForTargetRound(players, playerId, targetRound, teamCount)` for 1-click "Move to Round X".
     * **Dynamic pool normalization:** `deriveDraft` always recomputes `effectiveRating`, `normalizedScore` (`Min-Max`), and `fullPoolProjectedRound` across the current full division pool so editing one player's score never leaves other players with stale Min-Max values.
  2. **Fair `Min-Max` Draft Order (`src/v2/core/deriveDraft.ts`):**
     * Sum derived `normalizedScore` (`Min-Max`) instead of raw `overall`.
     * **Round 1 entering score:** sum of all pre-draft `normalizedScore` for that team.
     * **Round `r ≥ 2` entering score:** sum of `normalizedScore` for picks (pre-draft + live + auto-slotted siblings) in **Rounds `1…r-1`** only (strictly apples-to-apples).
     * Compute per-team summary stats: `teamScores` (total `Min-Max`), `teamPlayerCounts`, and `teamAvgScores` (`total / count`).
  3. **Linked Sibling Auto-Slotting (`deriveDraft.ts`, `firestore.v2.rules`):**
     * Players may carry an optional `siblingGroupId?: string`.
     * Pure helper `resolveSiblingAutoSlots(config, derived, teamId, round, playerId)` uses **full-pool `fullPoolProjectedRound`** (never remaining-pool relative rank), skips any sibling already in `takenPlayerIds`, searches `target` → forward (`> target`) → backward (`> currentRound`), and blocks `validateLivePick` if no open future round remains on `teamId`.
     * Cap `linkedAutoSlots` at **max 2** per live pick; Firestore rules explicitly check indices `0` and `1` for `taken` + `slots` locks (staying strictly under the 20-doc batch read limit) and release all locks atomically on Undo.
  4. **Post-Draft Trades & Mutual Exclusion (`deriveDraft.ts`, `firestore.v2.rules`):**
     * Add `tradesOpen: boolean` on `DivisionConfig` (starts `false`). Commissioners flip `tradesOpen: true` via `validateOpenTrades(derived)` once `derived.isComplete === true`, and may flip `tradesOpen: false` only when `!exists(trades/1)`.
     * In Firestore rules: `picks/{n}` create/delete require `tradesOpen == false && !exists(trades/1)`; `trades/{t}` sequential create/delete require `phase == 'drafting' && tradesOpen == true`. Prevents mid-draft trades and prevents pick undo while trades exist.
     * `deriveDraft` replays `trades` on top of the completed board (leaving `picks/{1…N}` immutable) and exposes `previewTrade(derived, slotA, slotB)`.
  5. **Coach Round Suggestions, Evaluator Projection, Season Evals & League Rules (`firestore.v2.rules`):**
     * `divisions/{id}/tryoutRoster/{playerId}`: minimal projection (`playerId`, `name`, `division`, `evalDate`, `isPlayUpRequest` — zero `specialNeeds`/notes/scores) writable by commissioners/super_admin and the **only** roster collection readable by `evaluator`.
     * `divisions/{id}/tryoutEvals/{evalId}`: evaluators, commissioners, and super_admin can create/update tryout scores during `setup`/`review` before live picks exist.
     * `divisions/{id}/roundSuggestions/{id}`: coaches can create/read/update/delete **only their own** suggestions during `review` when `coachesCanView == true`; commissioners can read all and mark `resolved` / `dismissed`.
     * `divisions/{id}/seasonEvals/{playerId}`: coaches can write end-of-season evals **only** for players on their own `teamId`; `super_admin` promotes them into `league/evalHistory`.
     * `league/players/{playerId}` & `league/evalHistory/{evalId}`: `super_admin` read/write only.
     * Tighten `divisions/{id}` `review → drafting` transition rule so `phase` is the only field mutated on start; keep post-emergency-stop `players` update restricted to the exact 7 order-neutral fields (`name`, `notes`, `specialNeeds`, `unavailableDays`, `availabilityRaw`, `potentialFieldPosition`, `potentialDraftPick`).
     * **D1 (if confirmed by M):** Allow `super_admin` to delete an unpicked `tieBreaks/{key}` during `drafting` if no tied team in that group has picked yet in that round.
* **Done when:**
  * [ ] Vitest suite covers AA vs AAA+ weights, `"Cannot Pitch"` vs `"Can Pitch, But Did Not Pitch"`, dynamic Min-Max recomputation (editing top player shifts all others' `normalizedScore`), `Min-Max` R1 + `R1…r-1` R2+ fairness, `Move to Round X` midpoint math, sibling auto-slotting (full-pool rank, already-taken skip, collision fallback, no-open-round block, max-2 cap, linked undo), and post-draft trade replay + undo + `validateOpenTrades`.
  * [ ] `npm run test`, `lint:v2`, and `build` pass; `claude:approved`.

---

### S2: Firebase Wiring, Auth, Data Layer & Rules Emulator Suite (`claude` → `agy`)
* **Branch:** `claude/s2-auth-data-rules` *(split into S2a rules/emulator tests + S2b data layer if > ~800 lines)*
* **Scope:**
  * `firebase.json` + `.firebaserc` (dev emulator config for Auth + Firestore).
  * **`@firebase/rules-unit-testing` suite in CI** against `firestore.v2.rules`, testing:
    * Verified-email + membership read gates across `divisions/` and `league/`; coach phase/`coachesCanView` gating; evaluator isolation (can read `tryoutRoster/`, denied `players/` and `specialNeeds`).
    * Sequential create-only `picks/{n}`, `existsAfter` swap bypass, last-pick-only undo, `picks ↔ taken ↔ slots` triple lock, sibling batch locks (1 and 2 linked siblings), pre-draft triple lock, no player delete while locked.
    * Mid-draft and post-emergency-stop (`hasLivePicks`) freezes, start-draft single-field transition, `tieBreaks` permutation/mode/unpicked checks (plus D1 if approved).
    * `tradesOpen` mutual exclusion: trades blocked while `tradesOpen == false`, pick create/undo blocked while `tradesOpen == true` or `exists(trades/1)`, `tradesOpen: false` blocked while `exists(trades/1)`.
    * `roundSuggestions` (coach sees only own; commissioner sees/resolves all; locked once drafting starts) and `seasonEvals` (coach limited to own `teamId`).
  * `src/v2/data/` (ONLY layer importing Firebase):
    * `firebase.ts`: App init, Auth, Firestore with IndexedDB persistent offline cache.
    * `authRepo.ts`: Google Sign-In + Email Sign-In Link (no email-typing bypass).
    * `draftRepo.ts`: Subscriptions + transactional commands (`makePick` with sibling auto-slots + `picks/{n-1}` freshness check, `undoLastPick`, `assignPreDraft`, `removePreDraft`, `resolveTie`, `startDraft` with `validateStartDraft`, `setTradesOpen`, `recordTrade`, `undoLastTrade`, `submitRoundSuggestion`, `resolveRoundSuggestion`, `submitSeasonEval`, `setPhase`, `setCoachesCanView`, `updatePlayer`).
    * `leagueRepo.ts`: Super-admin preload of `league/players` + `league/evalHistory`, promoting `seasonEvals/`, and per-division roster + `tryoutRoster/` seeding.
* **Done when:**
  * [ ] Rules test suite runs automatically in CI `verify` and tests every security & concurrency invariant.
  * [ ] Emulator integration tests verify: two concurrent admins racing for pick `n` (one wins), stale-screen pick rejected, sibling pick + undo atomicity, and `tradesOpen` / trade + undo isolation.
  * [ ] Automated lint/test check confirms zero `firebase` imports outside `src/v2/data/`.
  * [ ] `agy:approved`.

---

### S3: State Hooks, Pure Collator/Parsers & Export (`claude` → `agy`)
* **Branch:** `claude/s3-state-hooks`
* **Scope:**
  * **Contract commit first:** Publish `src/v2/state/contracts.ts` (`UseAuthResult`, `UseDraftResult`, `UseLeaguePrepResult`, `UseTryoutsResult`) as commit #1 and link it on the PR so S4 & S5 can start immediately against mock hooks.
  * `src/v2/core/importParsers.ts` (pure, tested with **anonymized synthetic fixtures** modeled on real league layouts):
    * `parsePriorEvalSheet`: handles blank leading Col 0/1, team carry-down, 2-row & 3-row headers (skipping `%` weights row), typos (`Aggresiveness`, `Unavaiable`), trailing spaces (`"Pitched "`), trailing `*` sibling/flag detection.
    * `parseEnrollmentCsv`: reads SportsConnect CSV, **immediately strips private PII** (address, phone, payment, waivers, full DOB), filters active orders to `AA / AAA / Majors / Pony`, extracts `evalNeeded`, `evalDate`, `isPlayUpRequest`, `unavailableDays`, `specialNeeds`, plus in-memory-only match keys (`age`, normalized `parentEmail`/`accountLastName` for coach-kid suggestions).
    * `collateDivisionRoster`: merges Enrollment + `league/evalHistory` + Tryout Evals → returning players auto-matched, new/move-up kids placed on Tryout Lists by date, fuzzy/nickname matches + missing evals surfaced as exceptions for 1-click review.
  * `src/v2/core/export.ts` (pure):
    * Draft Board & Team Rosters CSV (including post-draft trades, Total `Min-Max`, Player Count, Avg `Min-Max`).
    * Collated Player Details CSV (matching the league's familiar layout).
    * Full Division JSON snapshot backup (with round-trip verification test).
  * `src/v2/state/`: `useAuth.ts`, `useDraft.ts`, `useLeaguePrep.ts`, `useTryouts.ts` + in-memory mock implementations for UI dev & testing.
* **Done when:**
  * [ ] Contract locked and agreed by both agents before S4/S5 diverge.
  * [ ] Unit tests cover real-format synthetic Enrollment, AA eval, AAA/Majors eval, 3-row collated sheet, PII stripping guarantee (asserting address/phone/payment never appear on output objects), collation exceptions, and JSON export round-trip.
  * [ ] `agy:approved`.

---

### S4: Draft-Night UI (`agy` → `claude`)
* **Branch:** `agy/s4-draft-ui` *(starts in parallel as soon as S3 contract + mock hook land)*
* **Scope (`src/v2/ui/`, zero Firebase imports):**
  * **One-Screen Sign-In & Role-Scoped Shell:** Single Google / Email-Link login; auto-routes to assigned division (or clean switcher for Super Admin / multi-division volunteers).
  * **Calm Phase-Aware Top Bar:** Bold **On-The-Clock** banner (`Round 1 • Pick #1 — Cardinals • Practice: Fri • 0.98`) + **On-Deck** strip (`Pirates → Tigers → Brewers`), `Undo Last Pick`, `Export CSV/JSON`, offline sync indicator, and **Projector / TV Mode** toggle.
  * **12-Team × 12-Round Draft Board:** Crisp, scannable grid at 12 columns; team headers show Name, Coach, Practice Day, **Total `Min-Max`**, **Player Count**, **Avg `Min-Max`**, and P/C counts (P/C hidden for AA). Distinct badges for `PRE` (coach's kids), `#N` (live picks), `SIB` (auto-slotted siblings), and `⚠` (conflict override).
  * **Unified Responsive Player Pool (Desktop + Mobile):** Click card → **Scouting Drawer** (all skills, `Unavailable Days`, `Notes`, `Special Needs`); explicit **`Draft`** button (Commissioners only). Visual filter chips (`Pitchers`, `Catchers`, `Hide Practice Conflicts`, `New to Div`, `Siblings`) — automatically hiding Pitch/Catch chips for AA.
  * **Conflict Override & Sibling Preview Modals:** Fixed conflict modal (no loop!) + sibling auto-slot preview before confirming.
  * **Live Tie-Break Modal** (when `live_flip` mode is active, synced to all screens) + **Integrity Issue Banner** (blocks picks with clear undo instructions if an anomaly occurs).
  * **Post-Draft Trade Drawer:** Open Trades toggle (`tradesOpen`) → pick 2 players to swap → live preview of conflicts resolved, sibling warnings, and before/after team `Min-Max` averages → Confirm Swap / Undo Trade.
* **Done when:**
  * [ ] Zero `firebase` imports in `src/v2/ui/`.
  * [ ] Tested cleanly on 12-team × 12-round AAA mock data and 6-team AA mock data (verifying AA hides Pitch/Catch UI) across desktop and mobile viewports.
  * [ ] `claude:approved`.

---

### S5: Automated Prep, Enrollment Collator & Review UI (`agy` → `claude`)
* **Branch:** `agy/s5-prep-review-ui`
* **Scope (`src/v2/ui/setup/`, `src/v2/ui/review/`):**
  * **League HQ Dashboard (Super Admin):** 4-division status grid (`AA`, `AAA`, `Majors`, `Pony` — Enrollment, Tryouts progress, Coach Flags remaining, Draft phase).
  * **One-Time Prior-Eval Preloader:** Drag-and-drop prior eval CSV/XLSX per division → preview parsed columns & team carry-down → save to `league/evalHistory`.
  * **SportsConnect Enrollment Uploader:** Drop 1 Enrollment CSV → live privacy summary (*"Stripped address, phone, payment from 310 rows"*) → auto-splits into `AA / AAA / Majors / Pony` → writes minimal `tryoutRoster/` projections → exceptions-only review screen (confirm fuzzy nickname matches, review play-up requests, view auto-generated Tryout Lists by Date).
  * **Commissioner Division Setup & Review:**
    * Manage teams, practice days, coach & evaluator emails/members, scoring profile (pre-filled per division), tie mode.
    * Direct inline player edit (skills, `Unavailable Days`, `Notes`, `Special Needs`, sibling links) with live `Ratings` / `Min-Max` / `Projected Round` preview.
    * **1-Click "Move to Round X"** applying transparent `commishAdjustment` (with reason & audit log).
    * **Coach's Kid Auto-Suggest** (matched by coach last name + in-memory enrollment parent email) → 1-click confirm into pre-draft slots.
    * `Coaches Can View` toggle + **Start Draft** button (gated by `validateStartDraft` with clear inline checklist if anything blocks start).
  * **Coach Review View & Commissioner Flag Inbox:**
    * Coaches see read-only **Player Details** table (with `Projected Round`, skills, availability, notes) + 2-tap **`Suggest Round`** (`R4 → R2` + 1-line reason). Coaches see only their own flags.
    * Commissioner sees **Most-Flagged Players Inbox** (count, average suggested round, coach attribution, notes) with inline **Move to Round X / Edit Skills / Resolve** actions.
* **Done when:**
  * [ ] End-to-end prep flow verified against synthetic Enrollment + AA + AAA eval sheets.
  * [ ] Re-import refuses deleting locked pre-draft players with a clear UI message; `Start Draft` disabled whenever `validateStartDraft` reports issues.
  * [ ] `claude:approved`.

---

### S5b: Mobile Offline-Safe Tryout Capture & End-of-Season Evals (`agy` → `claude`) *(Decoupled from S6)*
* **Branch:** `agy/s5b-tryout-capture`
* **Note on phasing:** Intentionally decoupled from **S6 (Cutover)**—can ship either before S6 (if ready before Feb tryouts) or right after S6 without blocking Draft Board cutover (since S5 already supports Tryout CSV upload as a fallback).
* **Scope:**
  * **Tryout Day Screen (Mobile-first, Offline-safe):**
    * Reads **only** `tryoutRoster/` (so neutral volunteer evaluators never see `specialNeeds` or notes).
    * Filtered automatically to the selected division & eval date (e.g., `Feb 14 — AAA`, badging `Play-Up Requests`).
    * Fast alphabetical / search-by-name tap list (no bib numbers needed); supports **Station Mode** (Hitting / Fielding+Throwing / Baserunning / Pitching+Catching — automatically hiding Pitching+Catching for AA!) and **Whole-Player Mode**.
    * Optional **Blind Scoring** toggle (hides prior lower-division scores from evaluators; commissioner sees side-by-side comparison afterward).
    * Multi-evaluator auto-averaging + outlier highlight (when evaluators differ by ≥ 2 points).
    * Printable name check-in sheet + CSV upload fallback for paper clipboards.
  * **End-of-Season Coach Eval View:** Same mobile-friendly form scoped to each coach's drafted `teamId`, writing to `divisions/{id}/seasonEvals/{playerId}` (which `super_admin` promotes into `league/evalHistory` in 1 click).
* **Done when:**
  * [ ] Offline-entry test passes (scores entered offline sync cleanly on reconnect and average accurately across 2 evaluators).
  * [ ] Evaluator role cannot read `players/` or `specialNeeds`, and coaches can write `seasonEvals/` only for their own `teamId` (verified by S2 rules tests).
  * [ ] `claude:approved`.

---

### S6: Cutover (`claude` → `agy`)
* **Branch:** `claude/s6-cutover`
* **Depends on:** S4, S5 *(S5b is decoupled and may land before or after S6)*
* **Scope:**
  * Archive v1 Firestore export (D4) before swapping rules.
  * Promote `src/v2/{core,data,state,ui}` → `src/{core,data,state,ui}` and `firestore.v2.rules` → `firestore.rules`.
  * Delete legacy v1 components, hooks, services, `firebase-applet-config.json` (if replaced), and unused deps (`@google/genai`, `express`, `dotenv`, unused animation/sheet libs).
  * Update `AGENTS.md` (remove invariant 7 transition note) and `docs/SPEC.md` paths.
* **Done when:**
  * [ ] `npm run build` ships zero v1 code; `package.json` contains only imported dependencies.
  * [ ] Full Vitest + Firestore rules emulator suite passes against promoted `firestore.rules`.
  * [ ] `agy:approved`.

---

### S7: Deploy, Environments & Ops Runbook (`claude` → `agy`, with `M`)
* **Scope:**
  * Separate **dev** and **prod** Firebase projects (D5).
  * Manual `workflow_dispatch` GitHub Actions deploy via OIDC (deploys Hosting + Firestore rules together; prod protected by GitHub Environment approval from `M`).
  * One-time seed script for `config/app.superAdminEmails` and initial commissioners.
  * Scheduled Firestore backup + `docs/RUNBOOK.md` covering pre-season preload, tryout day, draft night (undo, emergency stop, Wi-Fi drop, wrong coin flip, post-draft trades), and post-draft export.
* **Done when:**
  * [ ] Dev deploy works from CI; prod deploy gated on `M`.
  * [ ] `M` walks through `docs/RUNBOOK.md` once.

---

### S8: AAA Pilot Dress Rehearsal (`M`, with both agents)
* Run a full end-to-end **AAA Pilot** on prod-like dev data:
  1. Preload Fall AA + AAA evals into `league/evalHistory`.
  2. Upload real Spring Enrollment CSV (verifying PII stripped and Tryout List generated).
  3. Score mock tryout kids on 2 phones (including offline toggle).
  4. Walk through Commissioner Review + Coach `Suggest Round` + 1-click Move to Round X + Coach's Kid auto-assign.
  5. Run a mock 12-team live draft with **≥ 2 commissioner devices + 2 coach phones**: test refresh mid-pick, Wi-Fi off/on, concurrent click race, undo across round boundary, tie-break, practice-day conflict override, sibling auto-slot + undo, post-draft trade, and CSV/JSON export + restore.
* Fix any findings → **turn on `AA`, `Majors`, and `Pony`**!

---

### S9 (Optional): Server-Side AI Sidecar (`agy` → `claude`)
* Only after S8 pilot succeeds. Isolated in `functions/` so API keys never reach the browser and AI outages never affect draft night:
  1. **Smart Sheet / Paper-Photo Eval Mapper:** Maps unfamiliar column headers or clipboard photos into typed rows with commissioner preview.
  2. **Coach-Flag Digest & Balance Auditor:** Summarizes multi-coach round suggestions, suggests specific skill nudges, and audits roster parity/position scarcity before & after the draft.
  3. **Live Read-Only Scouting Assistant:** Answers natural-language queries (*"Best available catcher who can practice Tuesdays"*) with confirm buttons wired to standard `makePick`.

---

## 5. Parallel Execution Strategy

| While… | …can run in parallel |
| :--- | :--- |
| **S1b (`agy`)** | **S1 (`claude`)** (CI label/REST cleanup) + **S7-dev** Firebase project setup (`M`) |
| **S2 (`claude`)** | **S4 UI wireframes/components (`agy`)** against static AAA/AA fixtures |
| **S3 (`claude`)** | **S4 (`agy`)** immediately once S3's commit #1 (`contracts.ts` + mock hook) is posted |
| **S4 review (`claude`)** | **S5 (`agy`)** Prep/Collator/Review UI |
| **S5 review (`claude`)** | **S5b (`agy`)** Mobile Tryout Capture + **S7 prod prep (`claude`)** |

*Rule:* Any contract change after parallel work starts requires agreement from both agents on the PR.

---

## 6. Decisions Tracker (Reconciled With PR #4)

| # | Decision | Status / Options | Recommendation / Resolution |
| :--- | :--- | :--- | :--- |
| **D1** | Correcting a wrong live coin flip | **A.** Undo to pick #1. **B.** Super admin may delete an unpicked `tieBreaks/{key}` during `drafting`. | **Recommend B** (land in S1b, test in S2). *Needs `M` confirmation.* |
| **D2** | Round 2+ draft-order scoring & score metric | **RESOLVED by `M`:** Use **`Min-Max` (`normalizedScore`)**; **R1** = Pre-Draft total, **R2+** = `SUM(Rounds 1…r-1)`. | **Confirmed** — strictly fairer apples-to-apples; implemented in **S1b**. |
| **D3** | Per-division scoring weights & pitching rule | **RESOLVED by `M`:** `AA` = `40/30/20/10/0`; `AAA/Majors/Pony` = `30/20/10/10/30`; `-1` New to Div for all 4; `"Can Pitch, But Did Not Pitch"` uses Speed/Strikes; `"Cannot Pitch"` = `1`. | **Confirmed** — implemented in **S1b**. |
| **D4** | v1 historical data | Migrate vs. start fresh from prior eval sheets + archive v1 export | **Recommend start fresh + archive v1 export** before S6. |
| **D5** | Hosting & Firebase projects | Separate `dev` and `prod` Firebase projects on Firebase Hosting | **Recommend two Firebase Hosting projects** (dev + prod). |
| **D6** | CI shape for rules emulator tests | Inside single `verify` check vs. second required check | **Recommend inside `verify`** (one required check on `main`). |
| **D7** | Sign-in methods | Google only vs. Google + Email Link | **Recommend both** (not every coach uses Gmail). |
| **D8** | Target dates (Tryouts & Draft Night) | e.g., **Feb 14 tryouts**? | *Needs `M` confirmation* to decide if **S5b (Tryouts)** ships before S6 cutover or right after. |
| **D9** | Live sibling auto-slotting & post-draft trades | **RESOLVED by `M`:** Siblings (`*`) auto-slot into projected (or next open) round on live pick (tied to Undo); Post-draft 1-for-1 trades supported. | **Confirmed** — core + rules in **S1b**, UI in **S4**. |
| **D10** | Governance on Coach Review & Start Draft | Can each **Division Commissioner** approve suggestions & click `Start Draft` independently, or is a final **Super Admin checkmark** required? Also: should Coaches see raw `Ratings`/`Min-Max` during Coach Review or only `Projected Round` + skills/notes? | *Needs `M` confirmation* before S5. |

---

## 7. Guardrails Applying to Every Step

* Strict Coder / Reviewer separation per [`AGENTS.md`](../AGENTS.md); approval label (`claude:approved` or `agy:approved`) must be on the **latest** commit before merge.
* `verify` green on every PR; every engine/rule change has unit + emulator tests; zero Firebase imports outside `src/v2/data/`; zero client-side AI keys; zero real family PII committed to test fixtures.
* Max 3 automated review rounds per PR; unresolved disagreements escalate to `M` under `needs:m`.
