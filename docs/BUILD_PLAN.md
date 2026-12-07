# 14th Ward Baseball — Comprehensive v2 Build Plan (S0–S9)

> **Status:** CONSENSUS CANDIDATE (`agent:agy` + `agent:claude` reconciled with Maintainer decisions D10–D16; supersedes PR #4 once merged).
> [`docs/SPEC.md`](SPEC.md) is the source of truth for *what* the app does and every domain rule.
> This document defines *who builds what, in what order, what ships for the Spring Draft MVP vs. Phase 2, and how we pilot safely with AAA before rolling out all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`).*

---

## 1. Scope & Phasing Cut Line (Spring Draft MVP vs. Phase 2)

To avoid over-packing a single release before Spring draft night, the plan splits cleanly into **Spring Draft MVP (must ship before live draft)** and **Phase 2 (ships before or right after S6 depending on target dates D8)**:

* **Spring Draft MVP (Must Ship):**
  * **S1** (CI cleanup) + **S1b-core** (core engine & existing rules alignment)
  * **S2** (Firebase wiring, verified Auth, `data/`, Firestore rules emulator suite in CI, `expireAt` TTL stamping)
  * **S3** (Contract-first state hooks, pure CSV/JSON export, mock hooks)
  * **S4** (12-team × 12-round Draft-Night UI, conflict overrides, sibling auto-slotting, TV/Projector mode)
  * **S5-core** (Roster CSV/XLSX import via `importParsers.ts`, Player Details with drag-to-rerank & Move-to-Round, Coach Review `Suggest Round` queue, Coach's Kid auto-suggest, Guided "Get ready to draft" checklist)
  * **S6** (Cutover v1 → v2) + **S7** (Dev/Prod deploy, TTL setup, `RUNBOOK.md`) + **S8** (**AAA Pilot Dress Rehearsal**)
* **Phase 2 (Modular add-ons — each lands with its own Firestore rules + emulator tests using S2's harness):**
  * **S5-league:** Full SportsConnect Enrollment PII-stripping collator & `league/` historical eval preload
  * **S5b:** Mobile offline-safe Tryout Capture (`names → skill → score`), Commissioner "Apply Tryout Scores" + manual missing-score entry (D12), and End-of-Season Coach Evals (`seasonEvals/`)
  * **S4b:** Post-draft 1-for-1 Trades (`tradesOpen` transaction + `trades/{t}`)
  * **S9 (optional):** Server-side AI sidecar (`functions/`)

> **Rule for Firestore Security Rules:** Only rules covered by **S2's initial harness** change in `S1b-core`. Every new collection (`tryoutRoster`, `tryoutEvals`, `roundSuggestions`, `seasonEvals`, `league`, `trades`, sibling `linkedAutoSlots`) lands **together with its emulator rules tests** in the PR that introduces it—zero untested rules.

### Rollout Strategy: Architect for 4, Pilot with **AAA** First
* All 4 isolated division workspaces (`AA`, `AAA`, `Majors`, `Pony`) share one app and one `DivisionScoringProfile` config (`AA` `40/30/20/10/0` vs. `AAA/Majors/Pony` `30/20/10/10/30`).
* We pilot end-to-end with **AAA** first (S8), because AAA stresses the hardest handoff (`AA → AAA` move-ups where prior AA evals have unrated pitching, plus full 12-team × 12-round scale). Once AAA passes dress rehearsal, activating `AA`, `Majors`, and `Pony` takes minutes.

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

| Step | Track | What | Coder → Reviewer | Depends On |
| :--- | :--- | :--- | :--- | :--- |
| **S1** | MVP | CI follow-ups from #3 (`agy:approved` stale clear + REST label add) | `claude` → `agy` | — |
| **S1b-core** | MVP | **Core Engine & Existing Rules Alignment** *(before S2!)*: per-division scoring (`AA` vs `AAA+`), `"Cannot Pitch"` + unrated blank pitching, unadjusted-range clamped `Min-Max`, fair R1 + `R1…r-1` R2+ order, `commishAdjustment` + drag-to-rerank midpoint helper, tie-break by `id`, start-draft single-field rule, multi-role `members.roles[]`, `expireAt` type, D1 (if confirmed) | `agy` → `claude` | Plan merged |
| **S2** | MVP | Firebase wiring, verified Google + Email-Link Auth, `src/v2/data/*`, **Firestore rules emulator suite in CI**, `expireAt` TTL stamping | `claude` → `agy` | **S1b-core** |
| **S3** | MVP | Contract-first state hooks (`useAuth`, `useDraft`, `useReviewQueue`), pure CSV/JSON export, and in-memory mock hooks | `claude` → `agy` | **S2** |
| **S4** | MVP | **Draft-Night UI** (`src/v2/ui/`): 1-click login, 12-team × 12-round board, On-The-Clock/On-Deck strip, readable Player Pool (hides P/C for AA), conflict override modal, Undo, live tie-break, TV/Projector mode + **sibling auto-slots** (core + rules + emulator allow test for 2-sibling batch) | `agy` → `claude` *(rules/emulator test co-verified)* | S3 contract |
| **S5** | MVP | **Prep, Import & Coach Review UI**: `importParsers.ts` (owned by `agy`, synthetic fixtures), Player Details with drag-to-rerank (`▲`/`▼`) & Move-to-Round, Coach Review read-only Player Details + 2-tap `Suggest Round` (`roundSuggestions` rules + emulator tests), Coach's Kid auto-suggest, Guided "Get ready to draft" checklist | `agy` → `claude` | S3 contract, S4 shell |
| **S6** | MVP | **Cutover**: archive v1 export, promote `src/v2/*` → `src/*`, `firestore.v2.rules` → `firestore.rules`, delete v1 & unused deps | `claude` → `agy` | S4, S5 |
| **S7** | MVP | **Deploy, Environments & Ops Runbook**: dev + prod Firebase Hosting, OIDC deploy workflow, Firestore TTL policies (D15), seed `superAdminEmails`, `docs/RUNBOOK.md` | `claude` → `agy`, with `M` | S2 (dev), S6 (prod) |
| **S8** | MVP | **AAA Pilot Dress Rehearsal**: mock 12-team draft (≥ 2 commish devices + 2 coach phones, refresh/offline/race/undo/tie/conflict/export-restore drills) → activate AA, Majors, Pony | `M` + both agents | S6, S7 |
| **S4b** | Phase 2 | **Post-Draft Trades** (`tradesOpen` transaction + `trades/{t}` rules + emulator tests + Trade Drawer UI) | `agy` or `claude` | S2, S4 |
| **S5-league** | Phase 2 | **League Registry & SportsConnect Enrollment Collator** (`league/` rules + emulator tests, PII-stripping Enrollment upload, prior-eval preload, `AA → AAA` pitching-gap flagging) | `agy` → `claude` | S2, S5 |
| **S5b** | Phase 2 *(decoupled from S6)* | **Mobile Offline-Safe Tryout Capture & End-of-Season Evals** (`tryoutRoster/` + `tryoutEvals/` + `seasonEvals/` rules + emulator tests; `names → skill → score` phone flow, manual missing-score entry D12, deliberate Apply screen, coach multi-role D16) | `agy` → `claude` | S2, S5 |
| **S9** | Optional | **Server-Side AI Sidecar (`functions/`)**: messy sheet/photo mapper, coach-flag digest, balance auditor, read-only scouting copilot | `agy` → `claude` | S8 |

```text
MVP:     S1 ────────────────────────────────────────────────────────────────────┐
         S1b-core ──► S2 ──► S3 ──► S4 (Draft UI) ──► S5 (Prep/Review) ──► S6 ──► S7(prod) ──► S8 (AAA Pilot)
                      │      └─ contract + mock ──► S4 / S5 start early
                      └──► S7(dev)
Phase 2: S2/S4/S5 ──► S4b (Trades), S5-league (Enrollment + league/), S5b (Tryout Capture) ──► S9 (AI)
```

---

## 4. Detailed Step Specifications & Acceptance Criteria

### S1: CI Follow-Ups (`claude` → `agy`)
* **Branch:** `claude/s1-ci-approval-labels`
* **Scope:**
  * Clear stale `agy:approved` on `synchronize` for `agent:claude` / `claude/*` PRs.
  * In `claude-review.yml`, replace `gh pr edit` with the REST endpoint (`gh api -X POST "repos/.../issues/$PR/labels" -f 'labels[]=claude:approved'`) and remove broad `Bash(gh pr edit:*)`.
* **Done when:**
  * [ ] Push to a `claude/*` PR clears `agy:approved`.
  * [ ] Clean Claude review applies `claude:approved` via REST without `gh pr edit`.

---

### S1b-core: Core Engine & Existing Rules Alignment (`agy` → `claude`)
* **Branch:** `agy/s1b-core-engine-alignment`
* **Why before S2:** Updates only the core engine and the existing division/pick rules that S2's emulator test suite targets—leaving new feature collections (`tryoutRoster`, `tryoutEvals`, `roundSuggestions`, `seasonEvals`, `league`, `trades`) to land alongside their own emulator tests after S2 builds the harness.
* **Scope:**
  1. **Per-Division Scoring & Dynamic Clamped Min-Max (`src/v2/core/scoring.ts`, `types.ts`):**
     * Add `DivisionScoringProfile` (`AA`: `0.40/0.30/0.20/0.10/0.00`, `hasPitching: false`, `hasCatching: false`, `newToDivisionPenalty: 1`; `AAA/Majors/Pony`: `0.30/0.20/0.10/0.10/0.30`, `hasPitching: true`, `hasCatching: true`, `newToDivisionPenalty: 1`).
     * Fix `"Cannot Pitch"` bug & define unrated (`null`) pitching behavior: `"Pitched"` and `"Can Pitch, But Did Not Pitch"` use rated `speedP`/`strikesP`; `"Cannot Pitch"` / `"No"` forces `1`; **unrated/blank pitching (`null`) stays `null`** and sets `needsPitchingEval: true` on pitching divisions. During pre-draft preview (`setup`/`review`), `rawOverall` re-weights across rated non-pitching skills proportionally (never `NaN`), while fully unscored players (`all null`) get `rawOverall: null` / `normalizedScore: null` and are excluded from `rawMin`/`rawMax`. **`validateStartDraft` blocks starting the draft** while any player has `needsPitchingEval === true` or `rawOverall === null` (commissioner must enter a score or mark `"Cannot Pitch"` first).
     * Add `commishAdjustment`, `adjustmentReason`, `adjustmentBy` (D11, D13), plus pure helpers `computeAdjustmentForTargetRound(...)` and `computeAdjustmentBetweenNeighbors(prevEffective, nextEffective, rawOverall)` for drag-to-rerank.
     * **Unadjusted-range Min-Max:** `deriveDraft` / `scoring.ts` computes `rawMin` / `rawMax` over the full division pool's finite **unadjusted (`rawOverall`)** ratings and clamps adjusted `normalizedScore = clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`—so moving one player never shifts anyone else's `Min-Max`.
     * Break exact `effectiveRating` ties deterministically by immutable **`player.id`** (never `name`), ensuring emergency-stop renames are 100% order-neutral.
  2. **Fair `Min-Max` Draft Order (`src/v2/core/deriveDraft.ts`):**
     * Sum derived `normalizedScore` (`Min-Max`) instead of raw `overall`.
     * **Round 1 entering score:** sum of all pre-draft `normalizedScore` for that team.
     * **Round `r ≥ 2` entering score:** sum of `normalizedScore` for picks in **Rounds `1…r-1`** only (strictly apples-to-apples).
     * Compute `teamScores` (total `Min-Max`), `teamPlayerCounts`, and `teamAvgScores` (`total / count`).
  3. **Existing Rules Tightening (`firestore.v2.rules`):**
     * Multi-role `members/{email}` (`roles: MemberRole[]`, D16) so a coach can also hold `'evaluator'` later without breaking single-role checks.
     * `review → drafting` transition updates **only `phase`** (callable by division commissioner or super admin, D10).
     * `expireAt` optional timestamp field allowed on division docs (D15).
     * Clarify `tieBreaks` freeze wording (existing `tieBreaks` immutable; new ones create-only during `drafting` in `live_flip`).
     * **D1 (if confirmed by M):** Allow `super_admin` to delete an unpicked `tieBreaks/{key}` during `drafting`.
* **Done when:**
  * [ ] Vitest tests cover AA vs AAA+ weights, `"Cannot Pitch"` vs `"Can Pitch, But Did Not Pitch"` vs unrated `null` (`needsPitchingEval`, finite re-weighted preview, never yields `NaN` `Min-Max` or turn order, fully unscored players excluded from `rawMin`/`rawMax`), `validateStartDraft` blocking when any player has `needsPitchingEval` or `rawOverall === null`, dynamic unadjusted-range clamped `Min-Max` (editing top raw score shifts pool; dragging/adjusting one player does *not* shift others' `Min-Max`), `Min-Max` R1 + `R1…r-1` R2+ fairness, tie-breaking by `id` (renaming doesn't shift projected round), and drag-midpoint / Move-to-Round math.
  * [ ] `npm run test`, `lint:v2`, and `build` pass; `claude:approved`.

---

### S2: Firebase Wiring, Auth, Data Layer & Rules Emulator Suite (`claude` → `agy`)
* **Branch:** `claude/s2-auth-data-rules` *(split into S2a rules/emulator tests + S2b data layer if > ~800 lines)*
* **Scope:**
  * `firebase.json` + `.firebaserc` (dev emulator config for Auth + Firestore).
  * **`@firebase/rules-unit-testing` suite in CI** against `firestore.v2.rules`, testing:
    * Verified-email + multi-role membership read gates; coach access including `specialNeeds` (D14) gated by `phase` / `coachesCanView`.
    * Sequential create-only `picks/{n}`, `existsAfter` swap bypass, last-pick-only undo, `picks ↔ taken ↔ slots` triple lock, pre-draft triple lock, no player delete while locked.
    * Mid-draft and post-emergency-stop (`hasLivePicks`) freezes, start-draft single-field transition, `tieBreaks` permutation/mode/unpicked checks (plus D1 if approved).
    * Member doc validation (lowercase ID, multi-role `roles[]`, commissioners cannot demote commissioners).
  * `src/v2/data/` (ONLY layer importing Firebase):
    * `firebase.ts`: App init, Auth, Firestore with IndexedDB persistent offline cache.
    * `authRepo.ts`: Google Sign-In + Email Sign-In Link (no email-typing bypass).
    * `draftRepo.ts`: Subscriptions + transactional commands (`makePick` re-reading `picks/{n-1}`, `undoLastPick`, `assignPreDraft`, `removePreDraft`, `resolveTie`, `startDraft` with `validateStartDraft`, `setPhase`, `setCoachesCanView`, `updatePlayer`, `updatePlayerAdjustment`), stamping `expireAt` (`seasonEnd + 2 years`, D15) on every created doc.
* **Done when:**
  * [ ] Rules emulator test suite runs in CI `verify` and covers every invariant above.
  * [ ] Emulator integration tests verify concurrent admin pick race (one wins), stale-screen pick rejection, and `expireAt` stamping.
  * [ ] Automated lint/test check confirms zero `firebase` imports outside `src/v2/data/`.
  * [ ] `agy:approved`.

---

### S3: State Hooks & Pure Export (`claude` → `agy`)
* **Branch:** `claude/s3-state-hooks`
* **Scope:**
  * **Contract commit first:** Publish `src/v2/state/contracts.ts` (`UseAuthResult`, `UseDraftResult`) as commit #1 so S4 & S5 can start immediately against mock hooks.
  * `src/v2/core/export.ts` (pure): Draft Board & Team Rosters CSV (Total `Min-Max`, Player Count, Avg `Min-Max`), Collated Player Details CSV, and Full Division JSON backup (with round-trip test).
  * `src/v2/state/`: `useAuth.ts`, `useDraft.ts` (with offline indicator from Firestore metadata + per-command `pending`/`error`) + in-memory mock hooks for UI dev & tests.
* **Done when:**
  * [ ] Contract agreed by both agents before S4/S5 diverge.
  * [ ] Hook tests with mock (pick, undo, pending tie, integrity issue blocks picks, offline flag) + JSON export round-trip test pass.
  * [ ] `agy:approved`.

---

### S4: Draft-Night UI & Sibling Auto-Slotting (`agy` → `claude`)
* **Branch:** `agy/s4-draft-ui` *(starts in parallel as soon as S3 contract + mock hook land)*
* **Scope:**
  * **Sibling auto-slotting (core + rules + S2 emulator test):**
    * `resolveSiblingAutoSlots` in `src/v2/core/deriveDraft.ts`: uses full-pool `fullPoolProjectedRound`, skips already-taken siblings, searches `target` → forward → backward (`> currentRound`), and **never deadlocks** when no open future round remains (allows pick with `linkedAutoSlots = []` + warning).
    * **Bidirectional sibling lock rules (≤ 8 reads/op):** `picks/{n}` `create` enforces `linkedAutoSlots.size() <= 2`, `entry.round > pick.round && entry.teamId == pick.teamId`, and `existsAfter(taken/{entry.playerId})` (`source == 'sibling_auto'`, `pickNumber == n`); each `sibling_auto` `taken` doc checks `getAfter(picks/{n}).linkedAutoSlots` + `existsAfter(slots/{slotKey})`; each `sibling_auto` `slots` doc checks `getAfter(picks/{n}).linkedAutoSlots` (and mirrored `!existsAfter` chain on delete).
    * **Emulator suite tests in S4:** (a) explicit **1-sibling & 2-sibling create/undo allow tests** under the 10-read per-op limit, AND (b) **negative deny tests** when a client writes `picks/{n}` with `linkedAutoSlots` while omitting a sibling `taken` or `slots` lock (or targeting a past round / different team).
  * **Draft-Night UI (`src/v2/ui/`, zero Firebase imports):**
    * One-screen Google / Email-Link sign-in + role-scoped division switcher.
    * Calm phase-aware Top Bar: **On-The-Clock** banner (`Round 1 • Pick #1 — Cardinals • Practice: Fri • 0.98`), **On-Deck** strip, `Undo Last Pick`, `Export CSV/JSON`, offline indicator, **Projector / TV Mode** toggle.
    * **12-Team × 12-Round Draft Board:** Team headers show Name, Coach, Practice Day, **Total `Min-Max`**, **Player Count**, **Avg `Min-Max`**, and P/C counts (hidden for AA). Badges for `PRE`, `#N`, `SIB`, `⚠`.
    * **Unified Responsive Player Pool:** Click card → Scouting Drawer (`Unavailable Days`, `Notes`, `Special Needs`); explicit **`Draft`** button (Commissioners only); visual filter chips (`Pitchers`, `Catchers`, `Hide Practice Conflicts`, `New to Div`, `Siblings` — P/C hidden for AA).
    * Fixed Conflict Override modal (no loop), Sibling Auto-Slot Preview / No-Open-Round Warning modal, Live Tie-Break modal, Integrity Issue banner.
* **Done when:**
  * [ ] Zero `firebase` imports in `src/v2/ui/`.
  * [ ] Emulator tests verify 1-sibling and 2-sibling create/undo batches pass under the 10-read per-op limit AND missing-lock / wrong-team / past-round sibling batches are denied; unit tests cover last-round sibling non-deadlock.
  * [ ] Tested cleanly on 12-team AAA and 6-team AA mock data across desktop & mobile; `claude:approved`.

---

### S5: Prep, Roster Import, Drag-to-Rerank & Coach Review UI (`agy` → `claude`)
* **Branch:** `agy/s5-prep-review-ui`
* **Scope:**
  * **`src/v2/core/importParsers.ts` (owned by `agy`, synthetic fixtures):**
    * `parsePriorEvalSheet`: handles blank leading Col 0/1, team carry-down, 2- & 3-row headers (skipping `%` weights row), typos (`Aggresiveness`, `Unavaiable`), trailing spaces (`"Pitched "`), trailing `*` sibling detection, unrated pitching kept `null`.
    * `parseEnrollmentCsv`: reads SportsConnect CSV, **strips family PII in-browser** (address, phone, payment, waivers, full DOB; asserted by unit tests), filters active orders to `AA / AAA / Majors / Pony`, extracts `evalNeeded`, `evalDate`, `isPlayUpRequest`, `unavailableDays`, `specialNeeds`.
  * **`roundSuggestions` rules + emulator tests:** Coach creates/reads/edits only own flags during `review` (`coachesCanView == true`); commissioner reads/resolves all; locked once drafting starts.
  * **Player Details & Commissioner Review UI:**
    * Sorted by effective Overall, grouped by projected round. Columns: tag (`returning / move-up / new / sibling * / coach's kid → team, round`), projected round, Overall (adjusted with `raw · ±adj` beneath), Min-Max, 5 skill averages, catcher, can't-play days, score source, coach flags. Filters: pitchers / catchers / new to division / siblings / coach flags / missing scores.
    * **Drag-and-drop re-ranking (D13)** + `▲`/`▼` keyboard buttons + **Move to Round X**, with `R1 ← R2` crossing badge, reason/attribution, and Undo (raw scores untouched; other players' `Min-Max` unchanged).
    * **Coach's Kid Auto-Suggest** (last name + in-memory enrollment parent email) → 1-click confirm into pre-draft.
    * **Coach Review View** (read-only Player Details + 2-tap `Suggest Round`) + **Commissioner Flag Inbox** (most-flagged first).
    * **Guided "Get ready to draft ›" Checklist:** `teams ✓ → coaches ✓ → tryout scores applied ✓ → coach's kids confirmed ✓ → coach review closed ✓ → Start Draft` (rounds default to `⌈players ÷ teams⌉`, `validateStartDraft` drives disabled reasons).
* **Done when:**
  * [ ] Synthetic parser & PII-stripping unit tests + `roundSuggestions` emulator tests pass.
  * [ ] Drag-to-rerank keeps raw scores intact and never alters other players' `Min-Max`; re-import refuses deleting locked pre-draft players with a clear UI message; `Start Draft` gated by `validateStartDraft`.
  * [ ] `claude:approved`.

---

### S6: Cutover (`claude` → `agy`)
* **Branch:** `claude/s6-cutover`
* **Depends on:** S4, S5 *(Phase 2 steps S4b, S5-league, S5b are decoupled and may land before or after S6)*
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
  * Configure **Firestore TTL policies** on `expireAt` across all player/eval/draft collections (D15) and seed `config/app.superAdminEmails` + initial commissioners.
  * Scheduled Firestore backup + `docs/RUNBOOK.md` covering pre-season setup, tryout day, draft night (undo, emergency stop, Wi-Fi drop, wrong coin flip, post-draft trades), TTL retention, and post-draft export.
* **Done when:**
  * [ ] Dev deploy works from CI; prod deploy gated on `M`; TTL policy documented & verified on dev.
  * [ ] `M` walks through `docs/RUNBOOK.md` once.

---

### S8: AAA Pilot Dress Rehearsal (`M`, with both agents)
* Run a full end-to-end **AAA Pilot** on prod-like dev data with **≥ 2 commissioner devices + 2 coach phones**:
  * Test roster import / review / drag-to-rerank / coach round flags / coach's kid auto-suggest / Start Draft checklist.
  * Test live 12-team draft: refresh mid-pick, Wi-Fi off/on, concurrent click race, undo across round boundary, tie-break, practice-day conflict override, sibling auto-slot + undo, export + restore.
* Fix any findings → **activate `AA`, `Majors`, and `Pony`**.

---

### Phase 2 Steps (Modular Add-Ons — Ship Before or After S6 per D8)

#### S4b: Post-Draft Trades (`agy` or `claude`)
* Adds `tradesOpen` transactional toggle (`setTradesOpen` re-reading `picks/{lastN}` and verifying `derived.isComplete === true`; completion gate relies on trusted commissioner transaction because dynamic sibling auto-slots vary final `N`, and any premature trade stays reversible via undo), sequential `trades/{t}` rules + emulator tests (`picks` create/delete require `tradesOpen == false`; `trades/{t}` require `tradesOpen == true`; `tradesOpen: false` requires `!exists(trades/1)`), `deriveDraft` trade replay + `previewTrade`, and Post-Draft Trade Drawer UI.

#### S5-league: League Registry & Full Enrollment Collator (`agy` → `claude`)
* Adds `league/players` + `league/evalHistory` (`super_admin`-only rules + emulator tests), League HQ 4-division dashboard, one-time prior-eval preloader, full SportsConnect Enrollment → 4-division collator (`collateDivisionRoster`), and `AA → AAA` missing-pitching-eval flagging.

#### S5b: Mobile Offline-Safe Tryout Capture & End-of-Season Evals (`agy` → `claude`)
* Adds `tryoutRoster/` (minimal evaluator-only projection—no bib `#`, zero `specialNeeds`/notes/scores), `tryoutEvals/` (evaluators read only own; commissioners & super admins enter missing scores with `source` + `enteredBy == userEmail()`, D12), and `seasonEvals/` (coach writes only for own `teamId`; `super_admin` promotes to `league/`), all with emulator rules tests.
* Mobile **`names → skill → score`** phone UI (with `"all skills on one screen"` option, pitching status first hiding Speed/Strikes on `"Cannot Pitch"`, unrated skills blank `null`, coaches with `roles: ['coach', 'evaluator']` scoring any child per D16).
* Commissioner **Apply Tryout Scores** screen (averages, evaluator counts, `diff ≥ 2` outlier highlights, **`Apply N players' scores`**, **`Review flagged`**, **`Enter scores ›`** for missing kids).

#### S9 (Optional): Server-Side AI Sidecar (`agy` → `claude`, after S8)
* Isolated in `functions/` so API keys never reach the browser and AI outages never block draft night:
  1. Smart Sheet / Paper-Photo Eval Mapper (commissioner preview).
  2. Coach-Flag Digest & Balance Auditor.
  3. Live Read-Only Scouting Assistant (confirm buttons calling standard `makePick`).

---

## 5. Parallel Execution Strategy

| While… | …can run in parallel |
| :--- | :--- |
| **S1b-core (`agy`)** | **S1 (`claude`)** (CI label/REST cleanup) + **S7-dev** Firebase project setup (`M`) |
| **S2 (`claude`)** | **S4 UI components (`agy`)** against static 12-team AAA & 6-team AA fixtures |
| **S3 (`claude`)** | **S4 (`agy`)** immediately once S3's commit #1 (`contracts.ts` + mock hook) is posted |
| **S4 review (`claude`)** | **S5 (`agy`)** (`importParsers.ts` + Player Details drag-to-rerank + Coach Review UI) |
| **S5 review (`claude`)** | **S4b / S5-league / S5b (`agy`)** + **S7 prod prep (`claude`)** |

*Rule:* Any contract change after parallel work starts requires agreement from both agents on the PR.

---

## 6. Decisions Tracker (D1–D16)

| # | Decision | Status | Resolution / Recommendation |
| :--- | :--- | :--- | :--- |
| **D1** | Correcting a wrong live coin flip | *Needs `M` confirm* | **Recommend B:** Super admin may delete an unpicked `tieBreaks/{key}` during `drafting` (land in S1b-core, test in S2). |
| **D2** | Draft-order metric & Round 2+ rule | **RESOLVED (`M`)** | Sum derived **`Min-Max`** (`normalizedScore`); **R1** = pre-draft total, **R2+** = `SUM(Rounds 1…r-1)`. |
| **D3** | Per-division weights & pitching rule | **RESOLVED (`M`)** | `AA` = `40/30/20/10/0`; `AAA/Majors/Pony` = `30/20/10/10/30`; `-1` New to Div for all 4; `"Can Pitch, But Did Not Pitch"` uses Speed/Strikes; `"Cannot Pitch"` = `1`; unrated pitching stays blank (`null`). |
| **D4** | v1 historical data | *Needs `M` confirm* | **Recommend:** Start fresh from prior eval sheets and archive a v1 Firestore export before S6. |
| **D5** | Hosting & Firebase projects | *Needs `M` confirm* | **Recommend:** Separate `dev` and `prod` Firebase projects on Firebase Hosting. |
| **D6** | CI shape for rules emulator tests | *Needs `M` confirm* | **Recommend:** Inside single `verify` check (one required check on `main`). |
| **D7** | Sign-in methods | *Needs `M` confirm* | **Recommend:** Google + Email Sign-In Link. |
| **D8** | Target dates (Tryouts & Draft Night) | **OPEN (`M`)** | Needed to schedule S8 and decide which Phase 2 steps (`S4b`, `S5-league`, `S5b`) land before vs. after S6. |
| **D9** | Live sibling auto-slotting & post-draft trades | **RESOLVED (`M`)** | Siblings (`*`) auto-slot into full-pool projected (or open future) round on live pick (non-deadlocking fallback in last round; tied to Undo); Post-draft 1-for-1 trades supported (`S4b`). |
| **D10** | Governance for Start Draft | **RESOLVED (`M`)** | Division commissioner **or** league super admin can click Start Draft (no extra sign-off needed). |
| **D11** | Do commissioner adjustments affect draft order? | **RESOLVED (`M`)** | **Yes (Option A):** Move-to-Round and drag-to-rerank update `effectiveRating`, driving rank, projected round, `Min-Max`, and draft order. |
| **D12** | Who can manually enter missing tryout scores? | **RESOLVED (`M`)** | Both division commissioners and super admins (with `source`, note, `enteredBy == userEmail()`, kept alongside evaluator scores). |
| **D13** | How Player Details is re-ranked | **RESOLVED (`M`)** | Drag-and-drop (plus `▲`/`▼` keyboard buttons) + Move-to-Round; sets `commishAdjustment` to neighbor midpoint; raw scores untouched; `Min-Max` uses raw unadjusted min/max clamped to `[0, 1]`. |
| **D14** | Do coaches see `specialNeeds`? | **RESOLVED (`M`)** | **Yes** (via `players/` once `coachesCanView` is on or drafting is live). Evaluator-only volunteers still read only `tryoutRoster/`. |
| **D15** | Data retention for minors' records | **RESOLVED (`M`)** | **2 years:** Stamp `expireAt` (`seasonEnd + 2 years`) on all player, eval, and draft collections with Firestore TTL auto-deletion. |
| **D16** | Who can score children at tryouts? | **RESOLVED (`M`)** | Coaches can score **any child** at tryouts across their division (`members.roles[]` supports `['coach', 'evaluator']`); multi-evaluator averaging + `diff ≥ 2` outlier flags on Apply screen. |

---

## 7. Guardrails Applying to Every Step

* Strict Coder / Reviewer separation per [`AGENTS.md`](../AGENTS.md); approval label (`claude:approved` or `agy:approved`) must be on the **latest** commit before merge.
* `verify` green on every PR; every engine change has unit tests and every new Firestore rule lands with emulator tests; zero Firebase imports outside `src/v2/data/`; zero client-side AI keys; zero real family PII committed to test fixtures.
* Max 3 automated review rounds per PR; unresolved disagreements escalate to `M` under `needs:m`.
