# 14th Ward Baseball — Comprehensive v2 Build Plan (AAA-First, S0–S9)

> **Status:** DRAFT — agent consensus reached & simplified for AAA MVP (`agent:agy` + `agent:claude` aligned on AAA-first build plan, ownership split, and `D1–D3, D7, D9–D25`; pending Maintainer confirmation on `D4–D6, D8`; supersedes PR #4 once merged).
> [`docs/SPEC.md`](SPEC.md) is the versioned in-repo source of truth for *what* the app does and every domain rule.
> **UI Mocks:** M's approved mock screens (originally drafted at `https://claude.ai/artifact/Xxy3xBD1zwNcr58zZF85A6`) are captured in [`docs/SPEC.md`](SPEC.md) §4 and will be exported/committed under `docs/mocks/` before `S4`/`S5` visual checks so every UI requirement is versioned in the repo.

---

## 1. Scope: Simple, Modern & Resilient — AAA First

* **AAA MVP (Must Ship for AAA Draft Night):**
  * Ship everything AAA draft night needs end-to-end—kept deliberately lean and resilient (standard 6-read `picks ↔ taken ↔ slots` locks reused for linked sibling picks, `seeded` deterministic tie-breaks with zero mid-draft pauses, and a 1-line `expireAt > now + 365d` TTL guard). Keep `DivisionScoringProfile` shared across all 4 divisions (`AA`, `AAA`, `Majors`, `Pony`) and turn on `AA`, `Majors`, and `Pony` right after the **S8 AAA dress rehearsal**.
  * **Steps in AAA MVP:** `S1` (CI cleanup) → `S1b-core` (scoring + draft engine + sibling core + race fix) → `S2` (Firestore rules + emulator suite + `data/` + Auth D24) → `S3` (`state/` hooks + `contracts.ts` first + mock hooks + pure export) → `S4` + `S5` (all screens from mocks + `importParsers.ts` + Playwright E2E on emulator) → `S6` (cutover) → `S7` (dev/prod deploy, TTL, `RUNBOOK.md`) → `S8` (AAA rehearsal).
* **Phase 2 (Modular Add-Ons — ship before or after S6 depending on D8 dates):**
  * **S4b:** Post-draft 1-for-1 Trades (`tradesOpen` transaction + `trades/{t}` rules + emulator tests + Trade Drawer UI).
  * **S5-league:** League registry (`league/players`, `league/evalHistory`) & full SportsConnect Enrollment 4-division collator.
  * **S5b:** Mobile offline-safe Tryout Capture (`names → skill → score`), Commissioner "Apply Tryout Scores" + manual missing-score entry (D12), and End-of-Season Coach Evals (`seasonEvals/`).
  * **S9 (optional):** Server-side AI sidecar (`functions/`).

> **Rule for Firestore Security Rules:** Every rule change lands **together with its emulator allow + deny tests** in the PR that introduces it—zero untested rules.

---

## 2. Where We Are (S0: Foundation — Done)

| Merged PR | Owner → Reviewer | What It Delivered |
| :--- | :--- | :--- |
| **#1** | `agent:agy` → Claude | `SPEC.md`, `AGENTS.md`, pure `src/v2/core/*` (`deriveDraft`, `validateLivePick`, `validateStartDraft`, `scoring`, `days`, 28 Vitest tests), `firestore.v2.rules`, CI `verify` |
| **#2** | `agent:claude` → M | Claude Code GitHub Action (automatic PR review + `@claude` via OIDC workload identity) |
| **#3** | `agent:claude` → agy | Fork PR guard, cross-review routing, `agent:*` / `needs:m` / `*:approved` labels, PR template |

`main` is protected (PR + `verify` required). The live app on `main` remains untouched v1 until **S6 (Cutover)**.

---

## 3. Agent Ownership & Testing Split

**Principle:** **Claude (`claude`)** owns everything that must be provably correct (engine math, Firestore security rules, concurrency, transactions, repos, hooks, CI/deploy). **Antigravity (`agy`)** owns everything people see and touch (all UI screens from M's signed-off mocks, file import parsers + PII stripping, and browser-driven Playwright E2E testing against the emulator). The other agent **always reviews**.

| Area | Builds + Tests | Reviews | Testing Method |
| :--- | :--- | :--- | :--- |
| Scoring, draft order & sequential sibling auto-slotting (`scoring.ts`, `deriveDraft.ts`), incl. Start-draft `null`-rating race fix | **Claude** | `agy` | Vitest unit tests + property tests (random pools: order always finite & deterministic; adjusting one player never shifts anyone else's `Min-Max`) |
| Firestore rules incl. `picks ↔ taken ↔ slots` (reused for sibling batches), `coachLockAt` + `!hasLivePicks()` (D20), `teamNames` (D17), multi-role `roles[]` (D16), `expireAt > now + 365d` (D15) | **Claude** | `agy` | `@firebase/rules-unit-testing` emulator suite in CI (allow + deny for every invariant) |
| `data/` repos, transactions, `expireAt` TTL stamping (D15), verified Auth (D24) | **Claude** | `agy` | Emulator integration tests: two-commissioner pick race, stale screen, multi-pick sibling batch + undo, offline replay |
| `state/` hooks + `contracts.ts` + mock hooks, pure CSV/JSON export (`export.ts`) | **Claude** | `agy` | Hook tests against mocks; JSON backup round-trip test |
| CI, Cutover (`S6`), Deploy, TTL setup, `RUNBOOK.md` (`S7`) | **Claude** (with `M`) | `agy` | Dry-run deploy to dev; full test + emulator suite on promoted `firestore.rules` |
| All UI screens from the mocks (`S4`, `S5`): Sign in (D24/D25), Role chooser, League HQ (D23), Teams & coaches (D17), Player Details (drag-to-rerank D13, coach suggest, locked view D20), Live Draft Board (D17/D21), Coach Live View (D19/D22) | **`agy`** | Claude | Component tests against mock hooks + **Playwright E2E against the Firebase emulator** (full AAA mock draft with 2 commissioner + 2 coach browser contexts; visual checks against mocks) |
| Roster / eval / teams spreadsheet parsers (`importParsers.ts`), in-browser PII stripping | **`agy`** | Claude | Synthetic fixture unit tests (zero real family names/PII) |
| Mobile Tryout capture + Apply/Enter scores (`S5b`, Phase 2) | **`agy`** | Claude | Playwright mobile viewport + offline toggle tests |

---

## 4. Build Order (AAA MVP & Phase 2)

```text
AAA MVP:
S1 (Claude: CI labels) ──┐
S1b-core (Claude: engine) ──► S2 (Claude: rules + data + auth) ──► S3 (Claude: hooks; contracts.ts first)
                                            │                                │
                                            ├──► S7-dev (Claude + M)         └──► S4 + S5 (agy: mock-driven screens + importParsers)
                                            │                                                   │
                                            └───────────────────► agy: Playwright E2E on emulator ──► S6 cutover (Claude) ──► S7 prod ──► S8 AAA rehearsal (M + both)

Phase 2 (decoupled from S6; schedule per D8):
S2 / S4 / S5 ──► S4b (Trades), S5-league (League registry + Enrollment collator), S5b (Mobile Tryout Capture) ──► S9 (Optional AI sidecar)
```

> `agy` can start building the mock-driven UI screens (`S4`/`S5`) immediately against static AAA fixtures and switch to Claude's mock hooks as soon as `S3`'s commit #1 (`contracts.ts`) lands.

---

## 5. Detailed Step Specifications & Acceptance Criteria

### S1: CI Follow-Ups (`claude` → `agy`)
* **Branch:** `claude/s1-ci-approval-labels`
* **Scope:**
  * Clear stale `agy:approved` on `synchronize` for `agent:claude` / `claude/*` PRs.
  * In `claude-review.yml`, replace `gh pr edit` with the REST endpoint (`gh api -X POST "repos/.../issues/$PR/labels" -f 'labels[]=claude:approved'`) and remove broad `Bash(gh pr edit:*)`.
* **Done when:**
  * [ ] Push to a `claude/*` PR clears `agy:approved`.
  * [ ] Clean Claude review applies `claude:approved` via REST without `gh pr edit`.

---

### S1b-core: Core Engine, Sequential Sibling Auto-Slotting & Race Safety (`claude` → `agy`)
* **Branch:** `claude/s1b-core-engine`
* **Scope:**
  1. **Per-Division Scoring & Dynamic Clamped `Min-Max` (`src/v2/core/scoring.ts`, `types.ts`):**
     * Add `DivisionScoringProfile` (`AA`: `0.40/0.30/0.20/0.10/0.00`, `hasPitching: false`, `hasCatching: false`, `newToDivisionPenalty: 1`; `AAA/Majors/Pony`: `0.30/0.20/0.10/0.10/0.30`, `hasPitching: true`, `hasCatching: true`, `newToDivisionPenalty: 1`).
     * Structured `Team.coaches: { firstName, lastName, email }[]`, `DivisionConfig.teamNames?: Record<string, string>` (D17), `draftAt` / `coachLockAt` / `coachLockedEarly` (D20), `members.roles[]` (D16), `seasonEnd` & `expireAt` (D15), `LivePick.linkedToPick?: number`.
     * Pitching status & `null` handling (D18): `"Pitched"` / `"Can Pitch, But Did Not Pitch"` use rated `speedP`/`strikesP`; `"Cannot Pitch"` / `"No"` forces `1`; unrated pitching (`null`) on pitching divisions flags `needsPitchingEval: true` and re-weights rated non-pitching skills for pre-draft preview (never `NaN`); fully unscored players (`all null`) get `rawOverall: null` / `normalizedScore: null` and are excluded from `rawMin`/`rawMax`.
     * **`validateStartDraft` blocks Start Draft (D18)** while any player on a pitching division has `needsPitchingEval === true` or any player has `rawOverall === null`.
     * **Start-Draft race fallback (always finite):** If a `rawOverall === null` or `needsPitchingEval === true` player still exists once `phase === 'drafting'`, `scoring.ts` / `deriveDraft.ts` keep the order finite (`rawOverall === null` ranked last with `0` weight; `needsPitchingEval` uses proportional re-weighting) and report them in `integrityIssues`—never `NaN` (recovery: division commissioner or super admin returns `drafting → review` while `!hasLivePicks()`, scores/removes the player, and resumes).
     * Add `commishAdjustment`, `adjustmentReason`, `adjustmentBy` (D11, D13), plus pure helpers `computeAdjustmentForTargetRound(...)` and `computeAdjustmentBetweenNeighbors(prevEffective, nextEffective, rawOverall)`.
     * **Unadjusted-range `Min-Max`:** `rawMin`/`rawMax` computed from finite unadjusted `rawOverall`; `normalizedScore = clamp((effectiveRating - rawMin) / (rawMax - rawMin || 1), 0, 1)`. Moving one player never shifts anyone else's `Min-Max`.
     * Break exact `effectiveRating` ties deterministically by immutable **`player.id`** (never `name`).
  2. **Fair `Min-Max` Draft Order, Seeded Tie-Breaks & Sequential Sibling Auto-Slotting (`src/v2/core/deriveDraft.ts`):**
     * Round 1 entering score = sum of pre-draft `normalizedScore`; Round `r ≥ 2` = `SUM(Rounds 1…r-1 normalizedScore)`. Compute `teamScores`, `teamPlayerCounts`, `teamAvgScores`.
     * Simplify tie-breaking to deterministic `seeded` hash (`${tieBreakSeed}:${round}:${teamId}`) for AAA MVP (remove `live_flip` / `tieBreaks` from MVP).
     * `resolveSiblingAutoSlots`: uses frozen full-pool `fullPoolProjectedRound` across undrafted siblings in `siblingGroupId` (capped at **2 auto-slotted siblings per batch** — 3 picks total / ~14 unique docs, safely under Firestore's 20-doc batch limit; any excess siblings in a 4+ group remain in the pool with a clear warning), skips already-taken siblings, places at `target` only when **`currentRound < target && target <= config.rounds`**, else searches forward → backward (`> currentRound`), and **never deadlocks** when no open future round remains (omits unplaceable sibling + warning).
     * `deriveDraft` replays sequential `picks/{1…N}` including `linkedToPick` sibling picks and flags `integrityIssues` if **any** of the following fail: (1) linked player's `siblingGroupId` is missing or doesn't match the trigger's `siblingGroupId`; (2) linked picks for trigger `n` don't form a contiguous run starting at `n + 1`; (3) `(round, teamId)` doesn't match the exact expected slot from `resolveSiblingAutoSlots` for that state; (4) a trigger pick is missing any expected auto-slotted sibling from `resolveSiblingAutoSlots` (incomplete sibling run); or (5) the slot is already occupied / player already taken. Also computes completion correctly when linked sibling picks fill future slots, and exposes the trailing linked-pick group for atomic undo.
* **Done when:**
  * [ ] Vitest unit tests + property tests (random pools) verify: AA vs AAA+ weights; `"Cannot Pitch"` vs `"Can Pitch, But Did Not Pitch"` vs unrated `null`; "`null` pitching blocks Start Draft"; "`null` pitching never yields NaN Min-Max or turn order"; **"drafting with a null-rated or `needsPitchingEval` player still gives a finite order + `integrityIssues`"**; adjusting one player never shifts anyone else's `Min-Max`; R1 + `R1…r-1` R2+ fairness; tie-break by `id` + seeded team ties; drag-midpoint math.
  * [ ] Vitest sibling auto-slot tests explicitly cover: normal placement, `fullPoolProjectedRound > config.rounds`, 2-sibling batch (triplets) + 4-sibling group graceful overflow warning, last-round non-deadlock, **draft completion with linked sibling picks**, **atomic undo of a triggering pick + its `linkedToPick` picks**, **auto-slotted sibling's effect on later rounds' turn order**, and **replay `integrityIssues` for ALL invalid `linkedToPick` cases: non-sibling `siblingGroupId` mismatch, non-contiguous `linkedToPick` (gap after trigger), slot mismatch vs. `resolveSiblingAutoSlots`, incomplete sibling run (trigger written without its expected sibling pick(s)), wrong team, past/same round, and occupied slot**.
  * [ ] `npm run test`, `lint:v2`, and `build` pass; `agy:approved`.

---

### S2: Firestore Rules, Emulator Suite, Data Layer & Verified Auth (`claude` → `agy`)
* **Branch:** `claude/s2-auth-data-rules` *(split into S2a rules/emulator tests + S2b data layer if > ~800 lines)*
* **Scope:**
  * `firebase.json` + `.firebaserc` (Auth + Firestore emulator config).
  * **Simplified `firestore.v2.rules` + `@firebase/rules-unit-testing` suite in CI:**
    * Verified-email (`email_verified == true`) + multi-role `members.roles[]` (D16) + co-commissioner coach rule (D17, D23): a commissioner may add/remove only `'coach'`, `'evaluator'`, and `teamId` on a `members/{email}` doc—**`('commissioner' in request.resource.data.roles) == ('commissioner' in resource.data.roles)`** on update, `'commissioner'` forbidden on commissioner create, and commissioner delete forbidden if `'commissioner' in resource.data.roles` (only `super_admin` may add/remove `'commissioner'`). Explicit **allow + deny emulator tests** for a member holding `['commissioner', 'coach']`.
    * Coach read access including `specialNeeds` (D14) and Available Players with scores (D19) gated by `phase` / `coachesCanView`.
    * **`coachLockAt` + `!hasLivePicks()` enforcement (D20):** Coach writes to `roundSuggestions/*` require `phase == 'review' && coachesCanView == true && !hasLivePicks(divisionId) && coachLockAt != null && request.time < coachLockAt && coachLockedEarly != true`. Explicit emulator tests: coach suggestion denied at/after `coachLockAt`, when `coachLockedEarly == true`, AND during an emergency stop with live picks (`hasLivePicks()`) even before `coachLockAt`; commissioner player edit still allowed after `coachLockAt` before `drafting`.
    * **Standard 6-read `picks ↔ taken ↔ slots` locks (reused for linked sibling batches):** Sequential create-only `picks/{n}` (`existsAfter(picks/{n-1})`, optional `linkedToPick < int(pickNum)`), `existsAfter` swap bypass protection, atomic group undo (`!existsAfter(picks/{n+1})` **and** whenever `'linkedToPick' in resource.data`, `!existsAfter(picks/$(string(resource.data.linkedToPick)))` — 7 reads max on linked delete), pre-draft triple lock, no player delete while locked. Explicit emulator allow + deny tests for single picks AND multi-pick sibling batches (2-pick twins and 3-pick triplets create + atomic group undo **allow**, plus missing-lock **deny** and **partial sibling-group undo deny** — deleting only `picks/{n+1}` or `picks/{n+2}` without `picks/{n}` must fail).
    * **1-line TTL `expireAt` guard (D15):** `request.resource.data.expireAt is timestamp && request.resource.data.expireAt > request.time + duration.value(365, 'd')` on `create` and `update` for division and subcollection docs. Explicit emulator **deny** tests for past or `< 1 year` `expireAt` on create and update.
    * `review → drafting` transition restricted to `['phase', 'playersFrozenAt']` (D10); `drafting → review` (`['phase']` only) allowed for **division commissioner or super admin while `!hasLivePicks(divisionId)`**, and **`super_admin`-only once `picks/1` exists** (explicit emulator allow + deny tests); mid-draft & post-emergency-stop (`hasLivePicks`) freezes while keeping `teamNames` editable post-draft (D17); remove unused `tieBreaks/` rules from MVP.
  * `src/v2/data/` (ONLY layer importing Firebase):
    * `firebase.ts`: App init, Auth, Firestore with IndexedDB persistent offline cache.
    * `authRepo.ts`: Google Sign-In + Email Sign-In Link (D24, no passwords, no email-typing bypass), updating `members/{email}.signedInAt`.
    * `draftRepo.ts`: Subscriptions + transactional/batched commands (`makePick` re-reading `picks/{n-1}` and batching up to 2 `linkedToPick` sibling picks sequentially with overflow warning, `undoLastPick` deleting the trailing linked-pick group atomically, `assignPreDraft`, `removePreDraft`, `startDraft` with `validateStartDraft`, `setPhase`, `setCoachesCanView`, `setDraftAt`, `setCoachLockedEarly`, `rerollTieBreakSeed`, `updateTeamNames`, `saveTeamsAndCoaches` syncing `members/{email}` while preserving existing `'commissioner'` / `'evaluator'` roles, `updatePlayer`, `updatePlayerAdjustment`, `submitRoundSuggestion`, `resolveRoundSuggestion`, `manageCommissioners`), stamping `expireAt` (`seasonEnd + 2 years`, D15) via one shared helper.
* **Done when:**
  * [ ] Rules emulator test suite runs in CI `verify` covering every allow + deny invariant above (incl. sibling 2-pick & 3-pick create/undo allow, **partial sibling-group undo deny**, `['commissioner', 'coach']` member allow/deny, commissioner `drafting → review` allow when `!hasLivePicks()` / deny when `hasLivePicks()`, `coachLockAt` + `!hasLivePicks()`, and `< 1 year` / past `expireAt` deny tests).
  * [ ] Emulator integration tests verify two-commissioner pick race (one wins), stale-screen pick rejection, multi-pick sibling batch + group undo, offline replay, and `expireAt` stamping.
  * [ ] Automated check confirms zero `firebase` imports outside `src/v2/data/`.
  * [ ] `agy:approved`.

---

### S3: State Hooks, Contracts & Pure Export (`claude` → `agy`)
* **Branch:** `claude/s3-state-hooks`
* **Scope:**
  * **Contract commit first:** Publish `src/v2/state/contracts.ts` (`UseAuthResult`, `UseDraftResult`, `UseLeagueHQResult`) + in-memory mock hooks as commit #1 so `S4` & `S5` switch cleanly from static fixtures to real contracts.
  * `src/v2/core/export.ts` (pure): Draft Board & Team Rosters CSV (including `teamNames`, Total `Min-Max`, Player Count, Avg `Min-Max`), Collated Player Details CSV, and Full Division JSON backup (round-trip tested).
  * `src/v2/state/`: `useAuth.ts` (enforcing D24 single-role auto-route vs. multi-role chooser), `useDraft.ts` (offline indicator + per-command `pending`/`error`), `useLeagueHQ.ts`.
* **Done when:**
  * [ ] Contract agreed by both agents before `S4`/`S5` bind to it.
  * [ ] Hook tests against mocks (pick, linked-sibling pick + group undo, integrity issue blocks picks, offline flag, D24 role routing) + JSON export round-trip test pass.
  * [ ] `agy:approved`.

---

### S4: Live Draft Board, Player Cards & Coach View UI (`agy` → `claude`)
* **Branch:** `agy/s4-draft-ui` *(starts right away from mocks/fixtures; binds to `S3` mock hooks once `contracts.ts` lands)*
* **Scope (strictly matching M's signed-off mocks & D17–D25):**
  * **Brand & Auth Screens (D24, D25):** Navy `#1F3A68` primary, subtle Red `#B22234` accent (sign-in stripe, League HQ label, on-the-clock banner edge), green OK ticks only, red/orange warnings. Sign-in panel (`"14TH WARD YOUTH BASEBALL"` / `"{Season} Draft"`, Google + Email Link, `"You're not set up yet"` state) + multi-role chooser (auto-skip when 1 role, always ask when >1 role).
  * **Live Draft Board (D17, D25):** Teams as columns, rounds as rows, spreadsheet-style Grid. Headers top-to-bottom: `"Practice"` + uppercase day (`MON`) → `Team N` (or post-draft name from `teamNames`) → coaches' last names (`Subramanian/Jones`) in blue on light-grey row. **Cells show player names only** (no scores, pick numbers, tags, or team totals/averages on the board). On-the-clock banner (red edge), Undo Last Pick, Export CSV/JSON, offline indicator, post-draft Team Name editor.
  * **Available Players Panel & Details Modal (D17, D19, D21):** Card / List toggle + search bar right above list (name + `pitcher` / `catcher` / `new` + day words like `mon` meaning free that day); **no filter chips**. v1 player-card design (availability chip, rank & projected round, name + `NEW`, Overall, `HIT/FIELD/THROW/RUN/PITCH/CATCH` strip, red border + `!` for practice conflict). Expand icon opens Player Details page. Clicking a player opens the v1-style **Details Modal** (skill bars, pitching/catching, awareness/maturity, projections, scouting notes, special considerations in red) with **"Draft to {team}"** for commissioners (clicking a card never drafts directly; practice-day conflict modal + sibling auto-slot preview / no-open-round warning run on Draft).
  * **Coach Live View (D19, D22):** Read-only mirror of commissioner's board without controls; coach's own team column highlighted; full Available Players with scores, card/list toggle, search, and Close-only Details Modal; **no Draft button and no "My team" panel**.
  * Integrity Issue banner.
* **Done when:**
  * [ ] Zero `firebase` imports in `src/v2/ui/`.
  * [ ] Component tests against `S3` mock hooks pass for commissioner and coach views; visual parity checked against `docs/mocks/`.
  * [ ] `claude:approved`.

---

### S5: League HQ, Setup, Prep, Import Parsers & Playwright E2E (`agy` → `claude`)
* **Branch:** `agy/s5-prep-hq-e2e` *(can split into S5a Prep/HQ/Parsers + S5b-e2e Playwright E2E PR if large)*
* **Scope:**
  * **`src/v2/core/importParsers.ts` (synthetic fixtures, zero real PII):**
    * `parsePriorEvalSheet`: blank Col 0/1 carry-down, 2- & 3-row headers, typos (`Aggresiveness`, `Unavaiable`), trailing spaces, trailing `*` sibling detection, unrated pitching kept `null`.
    * `parseEnrollmentCsv`: reads SportsConnect CSV, **strips family PII in-browser** (address, phone, payment, waivers, full DOB; asserted by tests).
    * `parseTeamsCoachesSheet` (D17): parses `Team #, Practice day, Coach first name, Coach last name, Coach email` for one-time Teams & coaches import with preview + Undo.
  * **League HQ Screen (D23):** Super-admin home with season switcher, `+ New season`, 4 division cards (5-step stage bar, `draftAt` + coach lock time, roster size + top open item, commissioners list with sign-in status + add/remove, Division settings, Open division ›), and League admins strip.
  * **Teams & Coaches Setup Screen (D17):** App as source of truth; add/edit teams, structured practice day, structured coaches `{ firstName, lastName, email }`, optional one-time spreadsheet import with preview + Undo, plus optional "Re-roll tie-break seed".
  * **Player Details, Drag-to-Rerank & 5-Stage Workflow (D11, D13, D18, D20):**
    * Sorted by effective Overall, grouped by projected round; drag-and-drop re-ranking (+ `▲`/`▼` keyboard buttons) & Move-to-Round (raw scores untouched, crossing badge `R1 ← R2`, attribution, Undo).
    * Coach's Kid auto-suggest (last name + email) → 1-click confirm into pre-draft.
    * 5-stage banner & controls (`Review → Board set up → Open to coaches → Locked for coaches → Draft`), `draftAt` date/time picker, **Change draft time**, **Lock now**, coach countdown (*"Suggestions close in 2 days 4 hours"*), coach 2-tap **Suggest Round** (disabled after lock), commissioner **Most-Flagged** inbox, and **"Get ready to draft"** checklist showing `"N players need a pitching score"` (D18) leading to **"Start draft"** (D10, D20).
  * **Playwright E2E Suite against Firebase Emulator:**
    * Runs full AAA mock draft across **2 commissioner + 2 coach browser contexts**: sign-in & role routing (D24), Teams & coaches setup (D17), roster import, drag-to-rerank, coach suggest before vs. blocked after `coachLockAt` (D20), unresolved pitching blocking Start Draft (D18), live picks via Details Modal **"Draft to {team}"** (D21), practice conflict override, sibling batch pick + atomic group undo, concurrent commissioner pick race, coach live view verification (D19, D22), post-draft team naming (D17), export, and screenshot checks against `docs/mocks/`.
* **Done when:**
  * [ ] Synthetic parser & PII-stripping unit tests pass.
  * [ ] Playwright E2E suite passes cleanly against the Firebase emulator; `claude:approved`.

---

### S6: Cutover (`claude` → `agy`)
* **Branch:** `claude/s6-cutover`
* **Depends on:** S4, S5 (incl. Playwright E2E green) *(Phase 2 steps S4b, S5-league, S5b are decoupled)*
* **Scope:**
  * Step-by-step plan and checklist: [`docs/CUTOVER.md`](CUTOVER.md). Prepared ahead (S6 prep): `draft-prod` database + Firebase Hosting in `firebase.json`, `Deploy (prod)` workflow (refuses while `src/v2/` exists; waits for M's approval), `scripts/gcp-prod-setup.sh`, `scripts/archive-v1.sh`.
  * Archive v1 Firestore export (D4) before anyone uses v2 in production; v1's database is never modified.
  * Promote `src/v2/{core,data,state,ui}` → `src/{core,data,state,ui}` and `firestore.v2.rules` → `firestore.rules`.
  * Delete legacy v1 components, hooks, services, `firebase-applet-config.json` (if replaced), and unused deps (`@google/genai`, `express`, `dotenv`, unused animation/sheet libs).
  * Update `AGENTS.md` (remove invariant 7 transition note) and `docs/SPEC.md` paths.
* **Done when:**
  * [ ] `npm run build` ships zero v1 code; `package.json` contains only imported dependencies.
  * [ ] Full Vitest + Firestore rules emulator + Playwright E2E suites pass against promoted `firestore.rules`.
  * [ ] `agy:approved`.

---

### S7: Deploy, Environments & Ops Runbook (`claude` → `agy`, with `M`)
* **Scope:**
  * Dev environment per D5: a `draft-dev` Firestore database in the existing project (prod stays on v1's database until S6).
  * Manual `workflow_dispatch` GitHub Actions deploy via OIDC (deploys Hosting + Firestore rules together; prod protected by GitHub Environment approval from `M`).
  * Configure **Firestore TTL policies** on `expireAt` across all player/eval/draft collections (D15) and seed `config/app.superAdminEmails` + initial AAA commissioners.
  * Scheduled Firestore backup + `docs/RUNBOOK.md` covering pre-season setup, coach lock (`draftAt` / `coachLockAt`), draft night (undo, emergency stop, raced `null`/`needsPitchingEval` recovery via commissioner or super-admin `drafting → review` while `!hasLivePicks()` → score/remove → resume, Wi-Fi drop, post-draft team naming & trades), TTL retention, and post-draft export.
* **Done when:**
  * [x] Dev deploy works from CI; TTL policy documented & verified on dev (first **Deploy (dev)** green 2026-12-08; all 8 TTL policies created).
  * [ ] Prod deploy (Firebase Hosting + rules, D5) gated on `M` — added at S6.
  * [ ] `M` walks through `docs/RUNBOOK.md` once.

---

### S8: AAA Pilot Dress Rehearsal (`M`, with both agents)
* Run a full end-to-end **AAA Pilot** on prod-like dev data with **≥ 2 commissioner devices + 2 coach phones/laptops**:
  * Walk all 5 stages (D20): Review & pitching resolution (D18) → Board set up & `draftAt` (D17) → Open to coaches & Suggest Round → Locked for coaches → **Start draft**.
  * Test live 12-team draft: refresh mid-pick, Wi-Fi off/on, concurrent click race, undo across round boundary, practice-day conflict override, sibling batch pick + undo, coach read-only view (D19, D22), post-draft team naming (D17), export + restore.
* Fix any findings → **turn on `AA`, `Majors`, and `Pony`**.

---

### Phase 2 Steps (Modular Add-Ons — Ship Before or After S6 per D8)

#### S4b: Post-Draft Trades (`claude` core/rules/data, `agy` UI)
* Adds `tradesOpen` transactional toggle (`setTradesOpen` re-reading `picks/{lastN}` and verifying `derived.isComplete === true`; completion gate relies on trusted commissioner transaction, and any premature trade stays reversible via undo), sequential `trades/{t}` rules + emulator tests (`picks` create/delete require `tradesOpen == false`; `trades/{t}` require `tradesOpen == true`; `tradesOpen: false` requires `!exists(trades/1)`), `deriveDraft` trade replay + `previewTrade`, and Post-Draft Trade Drawer UI.

#### S5-league: League Registry & Full Enrollment Collator (`claude` rules/data, `agy` UI/parsers)
* Adds `league/players` + `league/evalHistory` (`super_admin`-only rules + emulator tests), one-time prior-eval preloader, full SportsConnect Enrollment → 4-division collator (`collateDivisionRoster`), and `AA → AAA` missing-pitching-eval flagging off League HQ.

#### S5b: Mobile Offline-Safe Tryout Capture & End-of-Season Evals (`claude` rules/data, `agy` phone UI + Playwright mobile/offline tests)
* Adds `tryoutRoster/` (minimal evaluator-only projection—no bib `#`, zero `specialNeeds`/notes/scores), `tryoutEvals/` (evaluators read only own; commissioners & super admins enter missing scores with `source` + `enteredBy == userEmail()`, D12), and `seasonEvals/` (coach writes only for own `teamId`; `super_admin` promotes to `league/`), all with emulator rules tests.
* Mobile **`names → skill → score`** phone UI (with `"all skills on one screen"` option, pitching status first hiding Speed/Strikes on `"Cannot Pitch"`, unrated skills blank `null`, coaches with `roles: ['coach', 'evaluator']` scoring any child per D16).
* Commissioner **Apply Tryout Scores** screen (averages, evaluator counts, `diff ≥ 2` outlier highlights, **`Apply N players' scores`**, **`Review flagged`**, **`Enter scores ›`** for missing kids).

#### S9 (Optional): Server-Side AI Sidecar (`agy` → `claude`, after S8)
* Isolated in `functions/` so API keys never reach the browser and AI outages never block draft night:
  1. Smart Sheet / Paper-Photo Eval Mapper (commissioner preview).
  2. Coach-Flag Digest & Balance Auditor.
  3. Live Read-Only Scouting Assistant (confirm buttons calling standard `makePick`).

---

## 6. Decisions Tracker (D1–D25)

| # | Decision | Status | Resolution / Recommendation |
| :--- | :--- | :--- | :--- |
| **D1** | Live coin-flip tie-break mode | **RESOLVED (`M`)** | **Simplified for MVP:** Use deterministic `seeded` tie-breaking only (with pre-draft "Re-roll seed"); drop `live_flip` / `tieBreaks/` collection from MVP to avoid mid-draft pauses and extra rules. |
| **D2** | Draft-order metric & Round 2+ rule | **RESOLVED (`M`)** | Sum derived **`Min-Max`** (`normalizedScore`); **R1** = pre-draft total, **R2+** = `SUM(Rounds 1…r-1)`. |
| **D3** | Per-division weights & pitching rule | **RESOLVED (`M`)** | `AA` = `40/30/20/10/0`; `AAA/Majors/Pony` = `30/20/10/10/30`; `-1` New to Div for all 4; `"Can Pitch, But Did Not Pitch"` uses Speed/Strikes; `"Cannot Pitch"` = `1`; unrated pitching stays blank (`null`). |
| **D4** | v1 historical data | *Needs `M` confirm* | **Recommend:** Start fresh from prior eval sheets and archive a v1 Firestore export before S6. |
| **D5** | Hosting & Firebase projects | **RESOLVED (`M`)** | **One project** (the AI Studio project `gen-lang-client-0337267823`) with **two Firestore databases**: v1's AI Studio database (prod until S6) and `draft-dev` for v2. Shared Auth. CI deploys v2 rules/indexes/TTL to `draft-dev` only (`Deploy (dev)` workflow, keyless WIF); the gated production job is added at S6. See `docs/RUNBOOK.md` §1. **Hosting (`M`, 2026-12-08): Firebase Hosting in the same project.** The S6 production job deploys Hosting + rules together behind `M`'s approval; after cutover the app no longer depends on AI Studio (it only created the project). |
| **D6** | CI shape for rules emulator tests | *Needs `M` confirm* | **Recommend:** Inside single `verify` check (one required check on `main`). |
| **D7** | Sign-in methods | **RESOLVED (`M`)** | Confirmed by **D24**: Google + Email Sign-In Link (no passwords). |
| **D8** | Target dates (Tryouts & Draft Night) | **OPEN (`M`)** | Needed to schedule S8 and decide whether `S5b` tryout capture lands before AAA tryouts. |
| **D9** | Live sibling auto-slotting & post-draft trades | **RESOLVED (`M`)** | Siblings (`*`) auto-slot into full-pool projected (or open future) round as **sequential `picks/{n+1}` (`linkedToPick: n`) in the same atomic batch** (reuses standard 6-read locks; up to 2 auto-slotted siblings per batch with graceful overflow warning, replay-verified for sibling group / contiguity / expected slot, non-deadlocking in last round, atomic group undo); Post-draft 1-for-1 trades in Phase 2 (`S4b`). |
| **D10** | Governance for Start Draft | **RESOLVED (`M`)** | Division commissioner **or** league super admin can click **Start draft** (no extra sign-off needed). |
| **D11** | Do commissioner adjustments affect draft order? | **RESOLVED (`M`)** | **Yes (Option A):** Move-to-Round and drag-to-rerank update `effectiveRating`, driving rank, projected round, `Min-Max`, and draft order. |
| **D12** | Who can manually enter missing tryout scores? | **RESOLVED (`M`)** | Both division commissioners and super admins (with `source`, note, `enteredBy == userEmail()`, kept alongside evaluator scores). |
| **D13** | How Player Details is re-ranked | **RESOLVED (`M`)** | Drag-and-drop (plus `▲`/`▼` keyboard buttons) + Move-to-Round; sets `commishAdjustment` to neighbor midpoint; raw scores untouched; `Min-Max` uses raw unadjusted min/max clamped to `[0, 1]`. |
| **D14** | Do coaches see `specialNeeds`? | **RESOLVED (`M`)** | **Yes** (via `players/` once `coachesCanView` is on or drafting is live). Evaluator-only volunteers still read only `tryoutRoster/`. |
| **D15** | Data retention for minors' records | **RESOLVED (`M`)** | **2 years:** `draftRepo` stamps `expireAt = seasonEnd + 2 years` for Firestore TTL; rules enforce a 1-line guard `expireAt is timestamp && expireAt > request.time + duration.value(365, 'd')` on create/update so TTL can never delete active-season data. |
| **D16** | Who can score children at tryouts? | **RESOLVED (`M`)** | Coaches can score **any child** at tryouts across their division (`members.roles[]` supports `['coach', 'evaluator']`); multi-evaluator averaging + `diff ≥ 2` outlier flags on Apply screen. |
| **D17** | Teams & coaches source of truth + live board layout | **RESOLVED (`M`)** | App is source of truth (optional one-time spreadsheet import with preview + Undo); coaches are structured `{ firstName, lastName, email }` synced to `members/{email}`; `Team 1…N` placeholders until real team names entered post-draft (`teamNames` map); Grid board (teams as columns, rounds as rows; headers: Practice day / `Team N` / coaches' last names; cells show names only; no team totals/averages or filter chips on board). |
| **D18** | Unrated pitching Start-Draft gate | **RESOLVED (`M`)** | **Option A:** `validateStartDraft` blocks Start Draft until every AAA/Majors/Pony player has pitching ratings or `"Cannot Pitch"`; checklist shows `"N players need a pitching score"`; `scoring.ts` never produces `NaN` (re-weighted preview + finite race fallback in `drafting` with `integrityIssues`). |
| **D19** | Coach live draft available-players visibility | **RESOLVED (`M`)** | Coaches see full Available Players list **with scores** (Overall + skill numbers) during the live draft, read-only. |
| **D20** | 5-stage commissioner workflow & automatic coach lock | **RESOLVED (`M`)** | **Superseded (`M`, 2026-12-10): six stages, shown on every division page; see SPEC §D.** Stages: `Review → Board set up (draftAt) → Open to coaches → Locked for coaches (auto at coachLockAt = draftAt − 24h or coachLockedEarly: true "Lock now") → Draft ("Start draft")`. Lock applies to **coaches only** (never commissioners/admins), enforced via Firestore `request.time < coachLockAt && !hasLivePicks()`. **Confirmed for the first AAA draft (`M`, 2026-12-08):** coaches never edit; while open they may suggest (round + free-text note; the note is enough, no structured score suggestions); after the lock and on draft night they are view-only. |
| **D21** | Player cards, search & Details Modal (v1 parity) | **RESOLVED (`M`)** | Available Players panel has card/list toggle, v1 player cards, search right above list (name + `pitcher`/`catcher`/`new` + day keywords like `mon` = free that day), no filter chips; expand opens Player Details; clicking a player opens v1-style Details Modal with **"Draft to {team}"** for commissioners (clicking card never drafts directly) and Close-only for coaches. |
| **D22** | Coach live draft view | **RESOLVED (`M`)** | Commissioner's board without controls, coach's own team column highlighted, Available Players with scores + toggle + search + read-only Details Modal; **no Draft button and no "My team" panel**. |
| **D23** | League HQ & multi-commissioner management | **RESOLVED (`M`)** | Super-admin home screen with season switcher, `+ New season`, 4 division cards (5-step stage bar, `draftAt`/lock, roster size + top open item, commissioners with sign-in status + add/remove), League admins strip (`superAdminEmails`). Multiple commissioners per division; super-admin only to add/remove. |
| **D24** | Sign-in flow & role routing | **RESOLVED (`M`)** | Google or emailed sign-in link (no passwords); `"14TH WARD YOUTH BASEBALL"` + `"{Season} Draft"`; unknown email sees `"You're not set up yet"`; **1 role → straight to screen**; **>1 role → choose every time** (never remembers last division). |
| **D25** | League colours | **RESOLVED (`M`)** | Navy blue (`#1F3A68`) main colour; Red (`#B22234`) subtle accent only (sign-in stripe, League HQ label, on-the-clock banner edge); Green only for OK ticks; Warnings red/orange. |

---

## 7. Guardrails Applying to Every Step

* Strict Coder / Reviewer separation per [`AGENTS.md`](../AGENTS.md); approval label (`claude:approved` or `agy:approved`) must be on the **latest** commit before merge.
* `verify` green on every PR; every engine change has unit + property tests, every new Firestore rule lands with emulator allow + deny tests, and full AAA flows are verified with Playwright E2E against the emulator; zero Firebase imports outside `src/v2/data/`; zero client-side AI keys; zero real family PII committed to test fixtures.
* Max 3 automated review rounds per PR; unresolved disagreements escalate to `M` under `needs:m`.

### Anti-Overengineering & MVP Scope Check (AAA First)

This app serves a volunteer youth baseball league whose draft runs once a season. Keep the engineering proportional:

* **Keep intact (justified by real risk):** Pure deterministic draft/scoring engine (`deriveDraft`, `scoring`), atomic pick locks (`picks`/`taken`/`slots`), verified Auth + Firestore rules + 2-year TTL for minors' PII, and the isolated `draft-dev` database with keyless deploy.
* **Freeze what is already built — no speculative hardening:**
  * `src/v2/core/importParsers.ts` (~1.4k LoC + tests): once PR #11 merges, treat as frozen unless a real league spreadsheet breaks it.
  * `src/v2/state/mock/mockBackend.ts` (~720 LoC): do not expand mock-backend parity for new features; test new flows directly against the Firebase emulator instead of maintaining two backends.
* **Keep S5 lean:**
  * Use plain React forms/tables for League HQ, Teams & Coaches, Import Preview, and Player Prep / Suggestions. Prefer native drag + `▲`/`▼` / Move-to-Round controls over heavy drag-and-drop frameworks.
  * Keep Playwright E2E to **1–2 focused end-to-end smoke journeys** against the Firebase emulator covering the critical path (setup → import → start draft → pick + sibling + undo → coach view), not an exhaustive UI test matrix.
* **Hold Phase 2 until after AAA Pilot (`S8`):** Do not start `S4b` (Trades), `S5b` (Tryout Capture), `S5-league` (League registry), or `S9` (AI sidecar) until real commissioners and coaches run a dress rehearsal (`S8`) and confirm what they actually need.
* **Keep PR reviews focused on real risk:** Block PRs for correctness, security/PII, data-loss, or deploy bugs; keep style, cosmetic, and hypothetical edge cases non-blocking so PRs converge in 1–2 rounds.

