# v2 Build Plan

> **Status:** DRAFT. Drafted by Claude Code (`agent:claude`), to be reviewed by Antigravity (`agy`) and Claude, and approved by the maintainer (`M`).
> Once merged, this file is the step-by-step plan both agents build from. [`docs/SPEC.md`](SPEC.md) stays the source of truth for *what* the app does; this file says *who builds what, in what order, and how we know it's done*.

## How to use this plan

- Work is split into **steps** (S1, S2, …). Each step is one focused PR, or two if noted.
- Every step names a **Coder** and a **Reviewer**. They are always different agents, per [`AGENTS.md`](../AGENTS.md).
- A step may start when every step in its **Depends on** row is merged. Some steps run in parallel against an agreed interface (see [Parallel work](#parallel-work)).
- A step is done when every **Done when** box can be ticked on the merged PR.
- Steps are referred to by name (S2, S4, …), not GitHub PR numbers, which GitHub assigns.

## Where we are (S0: foundation, done)

| Merged | What it gave us |
|---|---|
| #1 (agy → Claude) | `SPEC.md`, `AGENTS.md`, pure core (`deriveDraft`, `validateLivePick`, `validateStartDraft`, scoring, days), 28 tests, `firestore.v2.rules`, CI `verify` |
| #2 (claude → M) | Claude Code GitHub Action: automatic review and `@claude`, authenticated by workload identity federation |
| #3 (claude → agy) | Fork guard, cross-review routing, `agent:*` / `needs:m` / `*:approved` labels, PR template |

`main` is protected: PR required, `verify` required, no force-push or delete. The v1 app is still what's live.

## Overview

| Step | What | Coder → Reviewer | Depends on |
|---|---|---|---|
| S1 | CI follow-ups from the #3 review | claude → agy | — |
| S2 | Firebase project wiring, auth, data layer, **rules test suite** | claude → agy | — |
| S3 | State hooks (`useAuth`, `useDraft`) and export | claude → agy | S2 |
| S4 | Draft-night UI: board, pool, pick and undo, ties, integrity banner | agy → claude | S3 contract (see below) |
| S5 | Setup UI: division, members, roster import, pre-draft, Start Draft | agy → claude | S3 contract, S4 shell |
| S6 | Cutover: promote `src/v2`, swap rules, delete v1 and unused deps | claude → agy | S4, S5 |
| S7 | Deploy, environments and ops runbook | claude → agy, with M | S2 (dev), S6 (prod) |
| S8 | Dress rehearsal with commissioners | M, with both | S6, S7 |
| S9 | *(Optional)* Server-side AI sidecar: import mapper first | agy → claude | S8 |

```text
S1 ─┐
S2 ──► S3 ──► S4 ──► S5 ──► S6 ──► S7(prod) ──► S8 ──► S9 (optional)
       └─ contract ─► S4/S5 can start early with a mock hook
S2 ──► S7(dev)
```

---

## S1: CI follow-ups (claude → agy)

**Branch:** `claude/ci-approval-labels`

**Scope**
- Clear `agy:approved` on `synchronize` for `agent:claude` PRs, mirroring the `claude:approved` step.
- In `claude-review.yml`, add `claude:approved` with a REST call (`gh api -X POST …/labels`). Replace the `Bash(gh pr edit:*)` tool permission with that exact call.

**Done when**
- [ ] A push to an `agent:claude` PR removes `agy:approved`.
- [ ] An `agent:agy` PR with a clean review gets `claude:approved` through the REST path, and `gh pr edit` is no longer allowed.

---

## S2: Firebase wiring, auth, data layer, rules tests (claude → agy)

**Branch:** `claude/s2-auth-data-rules`. Split into S2a (rules and emulator tests) and S2b (data layer) if the PR passes about 800 lines.

**Scope**
- `firebase.json` and `.firebaserc` (a dev project alias; see Decision D5) and the emulator config (Auth + Firestore).
- **`@firebase/rules-unit-testing` suite** in CI, run against `firestore.v2.rules`, covering at least:
  - no read without verified email and membership; coach gating by phase and `coachesCanView`;
  - sequential create-only picks, the `existsAfter` swap bypass, and undo of only the newest pick;
  - pick ↔ `taken` ↔ `slots` pairing and the pre-draft triple lock; no player delete while locked;
  - mid-draft freezes and the post-emergency-stop freezes while `picks/1` exists;
  - `tieBreaks` only in `live_flip`, as an exact permutation;
  - members: lowercase ID, and commissioners can't demote commissioners;
  - **new rule:** the transition into `drafting` changes only `phase` (fixes the Start Draft race from #1's review).
- `src/v2/data/` (the only layer importing Firebase):
  - `firebase.ts`: app, Auth, Firestore with persistent offline cache.
  - `authRepo.ts`: Google sign-in and email sign-in link. No email-only bypass.
  - `draftRepo.ts`: snapshot subscriptions plus commands, each as a **transaction** that re-reads what it depends on:
    - `makePick`: re-reads `picks/{n-1}` and the division, re-runs `validateLivePick`, writes the pick, `taken` and `slots`;
    - `undoLastPick`;
    - `assignPreDraft` / `removePreDraft` (a move is a remove plus an assign);
    - `resolveTie`;
    - `startDraft`: re-reads the division and pre-draft, re-runs `validateStartDraft`;
    - `setPhase`, `setCoachesCanView`.
- CI: add an emulator job (Java plus `firebase-tools`) so `verify` stays the single required check, or add a second required check (Decision D6).

**Out of scope:** UI, hooks, import parsing.

**Done when**
- [ ] The rules test suite runs in CI and covers every bullet above, including both races found in #1's review.
- [ ] `draftRepo` commands have emulator integration tests: two clients racing for pick *n* (exactly one wins), and a pick made from a stale screen is refused.
- [ ] No Firebase import outside `src/v2/data/`. This is checked by a lint rule or a test.
- [ ] `npm run test`, `lint:v2`, `build` and the emulator tests all pass.

---

## S3: State hooks and export (claude → agy)

**Branch:** `claude/s3-state-hooks`

**Scope**
- **Contract first.** Publish `src/v2/state/contracts.ts` (the types for `useAuth` and `useDraft`) as the **first commit**, and post it on the PR so S4 and S5 can build against it immediately.
- `useAuth()`: user, role per division (`super_admin` / `commissioner` / `coach`), sign-in and sign-out.
- `useDraft(divisionId)`: subscribes to the config, players, pre-draft, picks and tie-breaks; returns `deriveDraft(...)` output plus commands bound to `draftRepo`; exposes `pending`/`error` per command; shows an offline indicator from Firestore metadata.
- `src/v2/core/export.ts` (pure): board and roster CSV, plus a full JSON snapshot for backup. Both are covered by tests.
- A mock `useDraft` (in-memory, using `deriveDraft`) for UI development and tests.

**Done when**
- [ ] The contract hasn't changed after S4 started, or every change was agreed on the PR by both agents.
- [ ] Hook tests with the mock: pick, undo, pending tie, integrity issue blocks picks, offline flag.
- [ ] The JSON export can be re-imported into the emulator and produces the identical derived board (a round-trip test).

---

## S4: Draft-night UI (agy → claude)

**Branch:** `agy/s4-draft-ui`. Can start on the S3 contract plus the mock hook before S3 merges.

**Scope** (`src/v2/ui/`, no Firebase imports)
- App shell: sign-in screen, division picker, role-aware views.
- **Board:** rounds × teams grid, pre-draft and live entries, pick numbers, team scores, the team on the clock.
- **Player pool:** one component for desktop and phones (no separate mobile overlay); search and filters; conflict badges from `getPracticeConflicts`.
- **Pick flow:** confirm dialog; a practice-day conflict asks for a reason and sets `conflictOverride`; the button is disabled with the reason whenever `validateLivePick` fails.
- **Undo** of the newest pick (confirm dialog). **Tie prompt** shown on every admin screen in `live_flip`. **Integrity banner** with the "undo to pick #k" hint.
- **Coach view:** read-only, own team highlighted, visible only when the rules allow it.
- Offline and "reconnecting" indicator; export buttons.

**Done when**
- [ ] Works at 375px width and on desktop. No horizontal scroll on phones.
- [ ] Every pick, undo and tie action goes through the hook; no UI component writes data directly.
- [ ] Component tests with the mock hook for: on the clock, conflict override, a disabled pick with its reason, the tie prompt, the integrity banner.
- [ ] Claude's review finds no blocking issues (`claude:approved`).

---

## S5: Setup UI (agy → claude)

**Branch:** `agy/s5-setup-ui`

**Scope**
- Super admin: create a division (season, division, teams, rounds, tie mode, seed).
- Commissioner: manage coach members and team assignments; edit teams and practice days.
- **Roster import:** CSV/XLSX upload, then a pure parser in `src/v2/core/importParser.ts`, then a preview with row-level errors, then a save. Re-import keeps stable IDs (`processPlayers`) and **refuses to delete a player who holds a pre-draft lock** (the rules enforce this; the UI explains it).
- Pre-draft assignment, including "suggest coach's kids by last name" (port v1 `autoAssignByLastName` as a suggestion the commissioner confirms, not an automatic write).
- `setup ↔ review` controls, `coachesCanView`, and **Start Draft** (disabled with reasons from `validateStartDraft`).

**Done when**
- [ ] The import parser has unit tests using a real (anonymized) league sheet layout plus malformed rows.
- [ ] Start Draft can't be clicked while there are integrity issues, and the rules reject a stale start (covered in S2).
- [ ] `claude:approved`.

---

## S6: Cutover (claude → agy)

**Branch:** `claude/s6-cutover`

**Scope**
- Move `src/v2/{core,data,state,ui}` to `src/…`, and `firestore.v2.rules` to `firestore.rules`.
- Delete the v1 components, hooks and services, and `firebase-applet-config.json` if it's no longer used.
- Remove unused dependencies: `@google/genai`, `express`, `dotenv`, `xlsx` (if S5 chose another parser), and `motion` (if unused).
- Update `AGENTS.md` (invariant 7) and the `SPEC.md` layout sections.

**Done when**
- [ ] `npm run build` bundle has no v1 code, and the dependency list contains only what's imported.
- [ ] All tests are green after the move, with the rules suite pointing at `firestore.rules`.
- [ ] The v1 data export is archived (see D4) **before** v1 rules are replaced.

---

## S7: Deploy, environments, ops (claude → agy, with M)

**Scope**
- Two Firebase projects: **dev** (emulator plus a shared test project) and **prod** (see D5).
- Hosting (Firebase Hosting recommended, D5). Deploy is a manual GitHub Actions job (`workflow_dispatch`) using workload identity, with no long-lived keys. Rules and hosting are deployed together.
- Seed `config/app.superAdminEmails` and the first commissioners (a one-time script, run by M).
- Backups: a scheduled Firestore export, plus the in-app JSON export as the draft-night fallback.
- `docs/RUNBOOK.md` covering: before the draft, during the draft (undo, emergency stop, offline, a wrong coin flip), and after the draft (export, lock).

**Done when**
- [ ] The dev deploy works from CI. The prod deploy is gated on M's approval (an environment protection rule).
- [ ] The runbook has been walked through once by M.

---

## S8: Dress rehearsal (M, with both agents)

- A mock draft on prod-like data with **at least 2 commissioner devices and 2 coach phones**.
- Script: refresh mid-pick; Wi-Fi off and on; two admins clicking at once; undo across a round boundary; a tie (in each mode used); a conflict override; export, then restore into dev.
- Both agents triage findings into issues (`agent:*` + `needs:m`); blockers are fixed before draft night.

**Done when:** M signs off, and the commissioners have signed off on the round 2+ scoring rule (D2).

---

## S9 (optional): AI sidecar (agy → claude)

Only after S8. It runs server-side (`functions/`), never blocks a pick, and the key never reaches the browser (AGENTS invariant 5). Order:
1. Import mapper, with a preview the commissioner confirms.
2. Read-only balance auditor.
3. Scouting copilot: its suggestions are buttons that call the normal `makePick`.

---

## Parallel work

| While… | …can run in parallel |
|---|---|
| S2 (claude) | S1 (claude, tiny), S7-dev groundwork. **agy:** wireframes and S4 layout against static fixtures. |
| S3 (claude) | **agy:** S4, starting on the S3 contract commit plus the mock hook. |
| S4 review (claude) | **agy:** S5. **claude:** S7 prod prep. |

Rule: a step that builds on an unmerged contract rebases onto `main` once that contract merges, and **contract changes need both agents' agreement on the PR**.

## Applies to every step

- Cross-review per `AGENTS.md`; the reviewer's approval label is on the **latest** commit before merge.
- `verify` green; new behavior has tests; no Firebase outside `data/`; no AI keys client-side.
- At most 3 review rounds per PR; after that, the open points go to M under `needs:m`, and smaller items move to a follow-up step instead of holding the PR.
- PR description uses the template (Agent / Reviewer / checklist).

## Decisions for M

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Correcting a wrong live coin flip | **A.** Strict: only fixable by undoing to pick #1. **B.** Super admin may delete a `tieBreaks` doc during drafting if no tied team has a slot in that round. | **B**, added in S2. |
| D2 | Round 2+ scoring counts **all** pre-draft picks (differs from v1) | Keep v2 rule, or revert to v1 | Keep v2; confirm with commissioners before S8. |
| D3 | Default tie mode | `seeded` / `live_flip` per division | `seeded` default; `live_flip` where commissioners want the ceremony. |
| D4 | v1 data | Migrate to v2, or start fresh from the roster sheets and archive a v1 export | Start fresh and archive. |
| D5 | Hosting and projects | Firebase Hosting with separate dev and prod projects, or keep the current AI Studio / Cloud Run host | Firebase Hosting, two projects. |
| D6 | CI shape | Rules tests inside `verify`, or a second required check | Inside `verify` (one check to require). |
| D7 | Sign-in methods | Google only, or Google plus email link | Both. Some coaches don't use Google accounts. |
| D8 | Target draft date | — | Needed to schedule S8 and decide whether S9 happens before draft night. |

## Housekeeping (done in this PR)

- `SPEC.md` §7 called the steps "PR #2/#3/#4", but those numbers are now taken by other PRs. It now points to the S-steps in this plan.
- `AGENTS.md` invariant 7 said "until PR #3 cuts over". It now says "until S6".
