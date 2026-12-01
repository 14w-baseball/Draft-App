# 14th Ward Baseball Draft App — v2 Architecture & Specification

> Synthesized from independent codebase reviews by Antigravity and Claude Code.
> This document is the shared source of truth for all v2 pull requests.

## 1. Goals & Non-Negotiable Invariants

1. **Deterministic Draft Core:** All turn order, cumulative score math, tie-breaking, conflict detection, and undo logic live in pure, unit-tested TypeScript (`src/v2/core/`). LLMs are **never** in the critical path of recording a pick.
2. **Database-Enforced Concurrency & Integrity:** No client-side race conditions, duplicate players, or double-filled board slots. Live picks are numbered `1, 2, 3…` and enforced create-only in Firestore Security Rules alongside `taken/{playerId}` and `slots/{round}-{teamId}` lock documents.
3. **Youth Data Privacy:** Player rosters contain minors' names, evaluations, notes, and `specialNeeds`. **No unauthenticated reads (`allow read: if true`) are permitted anywhere on division data**, and auth requires `email_verified == true`.
4. **Survives Draft-Night Chaos:** Page refreshes, dropped Wi-Fi (Firestore offline cache + JSON/CSV export), and multiple admins viewing simultaneously all derive the exact same board from the same pick log.
5. **Simplicity & Modularity:** Target ~1,500–2,000 lines total across 4 one-way layers (`core` ← `data` ← `state` ← `ui`), with the critical draft engine in pure, 100%-tested TypeScript.

---

## 2. Target Repository Layout (Modular 4-Layer Architecture)

Until PR #3 cuts over from v1, v2 code lives under `src/v2/` and rules in `firestore.v2.rules`. In PR #3, `src/v2/*` is promoted to `src/{core,data,state,ui}` and `firestore.v2.rules` → `firestore.rules`.

```text
src/
├── core/       # Layer 1: Pure TypeScript (ZERO React, ZERO Firebase)
│               #   types.ts, days.ts, scoring.ts, deriveDraft.ts, filters.ts, export.ts
├── data/       # Layer 2: Persistence & File I/O (ONLY layer allowed to import Firebase)
│               #   firebase.ts, authRepo.ts, draftRepo.ts, importParser.ts
├── state/      # Layer 3: Thin React Hooks (bridges core + data)
│               #   useAuth.ts, useDraft.ts
└── ui/         # Layer 4: Pure Presentation Components (ZERO Firebase imports)
                #   layout/, setup/, board/, pool/, shared/
functions/      # Optional (PR #4): Isolated server-side AI sidecar
```

Dependency rule: `ui → state → data → core` (and `ui` may import pure types/helpers from `core`, never from `data` or `firebase`).

---

## 3. Firestore Data Model (v2)

Root path per division: `divisions/{seasonId}_{division}` (e.g., `divisions/2026_SPRING_MAJORS`).

```text
config/app                                  { activeSeasonId, superAdminEmails[] }

divisions/{divisionId}                      DivisionConfig (teams[], rounds, phase: 'setup'|'review'|'drafting', coachesCanView, tieBreakSeed, tieBreakMode, playersFrozenAt)
divisions/{divisionId}/members/{email}      { email, name, role: 'commissioner' | 'coach', teamId? }  // doc ID is lowercase email
divisions/{divisionId}/players/{playerId}   Player (UUID id, normalized day enums, frozen when phase === 'drafting')
divisions/{divisionId}/preDraft/{slotKey}   PreDraftPick ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by, at })
divisions/{divisionId}/picks/{n}            LivePick ({ n, round, teamId, playerId, by, at, conflictOverride? })  // n = "1","2","3"...
divisions/{divisionId}/taken/{playerId}     { playerId, source: 'pre_draft' | 'live', pickNumber?, slotKey? }
divisions/{divisionId}/slots/{slotKey}      { slotKey, round, teamId, source: 'pre_draft' | 'live', pickNumber? }
divisions/{divisionId}/tieBreaks/{key}      TieBreakResolution ({ key, round, groupKey, orderedTeamIds[], method, resolvedBy, resolvedAt })
```

### Why this schema eliminates v1 bugs
* **No stored `currentTurn`, `turnIndex`, `turnOrder`, or `complete` phase:** All turn state and draft completion (`phase: 'complete'`) are computed by `deriveDraft(config, players, preDraftPicks, livePicks, tieBreaks)`. Because `'complete'` is derived rather than stored in Firestore, undoing the final pick immediately reopens `phase: 'drafting'` without needing a separate phase write.
* **Triple atomic lock on live picks (no double-picks, duplicate players, or overwritten slots):** Writing live pick `n` atomically creates `picks/{n}`, `taken/{playerId}`, and `slots/{round}-{teamId}` in one batch/transaction. All three are create-only (`allow update: if false`), and cross-checked with `existsAfter`/`getAfter`.
* **Atomic locks on pre-draft assignments:** Creating `preDraft/{slotKey}` during `setup`/`review` verifies `players/{playerId}` exists and atomically creates `taken/{playerId}` and `slots/{slotKey}`. Deleting `players/{playerId}` is blocked while `taken/{playerId}` exists so roster re-imports can never strand a pre-draft assignment. `preDraft` forbids `update`; moving a pre-draft player runs `removePreDraft` (deleting all 3 docs) followed by `assignPreDraft` (creating the new 3 docs) so old locks can never be orphaned.
* **Persistent, multi-admin Undo:** Deleting only the newest live pick `picks/{maxN}` + its matching `taken/{playerId}` + `slots/{slotKey}` cleanly rolls back across every open browser and survives refreshes. Pre-draft coach's kids live in `preDraft/` and can never be accidentally undone during a live draft.
* **Frozen mid-draft & post-emergency-stop config:** Once `phase == 'drafting'`, `players/` and `preDraft/` are frozen, and commissioners may only toggle `coachesCanView` on `divisions/{id}`. Leaving `drafting` (emergency stop back to `review`) is restricted to `super_admin`. While live picks exist (`exists(picks/1)`), order-affecting fields (`teams`, `rounds`, `tieBreakSeed`, `tieBreakMode`), `preDraft/`, `tieBreaks/`, and player scores/additions/deletions remain frozen even during `review`; only order-neutral player metadata (e.g., fixing a typo in `name`, `notes`, `specialNeeds`, or availability) and resuming `review → drafting` are permitted.

---

## 4. Draft Rules & Derived State (`deriveDraft`)

1. **Phases:** Stored phases are `setup` → `review` → `drafting`. Derived phase adds `complete` whenever `config.phase === 'drafting'` and `isComplete === true`.
   * Valid transitions: `setup ↔ review → drafting`. Transitioning `review → drafting` must pass `validateStartDraft(config, derived)` (requiring `integrityIssues.length === 0`) so lowered `rounds` or removed teams can never lock a live draft. Emergency `drafting → review` is `super_admin` only (and cannot return to `setup` while live picks exist).
   * Coach visibility during `review` is a boolean `coachesCanView` on `DivisionConfig`.
2. **Projected Rounds:** Players are ranked descending by `overall` (tie-broken by name). Projected round is `Math.floor(rankIndex / teams.length) + 1` (dividing by **team count**, not `rounds`).
3. **Cumulative Team Score Entering Round `r`:**
   * Sum of `player.overall` for every player already committed to that team entering Round `r`: **all** `preDraftPicks` for that team **plus** all `livePicks` for that team in rounds `< r`.
   * **Note vs. v1 (requires commissioner sign-off):** v1 counted all pre-draft picks in Round 1, then only picks in rounds `< r` from Round 2 onward (temporarily ignoring later-round coach's kids in Round 2). v2 counts all pre-draft picks in every round so committed talent stays consistent across all rounds.
   * Scores are rounded to 2 decimal places (`Math.round(sum * 100)`) before comparison to avoid IEEE-754 float drift breaking exact ties.
   * Lowest cumulative score picks first.
4. **Sequential Replay & Integrity Checks:**
   * `deriveDraft` replays `preDraftPicks` and `livePicks` in `n` order (`1, 2, 3…`), checking round bounds (`1..config.rounds`), team/player existence, slot uniqueness, player uniqueness, and expected turn order.
   * Occupied slots are **never** silently overwritten. Any anomaly is surfaced in `integrityIssues: string[]`, and `validateLivePick` blocks further picks until resolved/undone.
5. **Pre-Draft Slot Skipping:**
   * If a team already has a pre-draft pick in Round `r`, that team does not make a live pick in Round `r` and is excluded from Round `r`'s live turn order.
6. **Tie-Breaking (Zero Skipped Teams):**
   * Tied teams within Round `r`'s participating teams are grouped by exact rounded score.
   * Every tied group is **expanded into individual team IDs** in order so every tied team makes a pick in Round `r`.
   * **Mode `'seeded'` (default):** Deterministic hash of `${tieBreakSeed}:${round}:${teamId}` settles ties immediately without blocking popups. Stored `tieBreaks` documents are **ignored** in `seeded` mode and rejected by Firestore rules.
   * **Mode `'live_flip'` (optional):** If a tied group has no matching `TieBreakResolution` yet, `deriveDraft` returns `pendingTie` and `nextTurn: null` so **all connected admin screens** display the tie-break prompt. Once resolved and persisted to `tieBreaks/{key}` (enforced in rules to be an exact permutation of `groupKey` before picks in that group are made), all screens advance in sync.
   * **Undo & tie-break reuse:** If an undo returns the draft to a previously resolved tie in the same round with the same tied group, the existing `tieBreaks/{key}` resolution is intentionally reused (keeping the original flip result).
7. **Practice-Day Conflict Detection:**
   * Both `team.practiceDays` and `player.unavailableDays` are normalized to `DayOfWeek[]` (`'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN'`).
   * Conflicts are computed by exact set intersection (`getPracticeConflicts`), eliminating substring bugs (`"Tuesday"` vs `"Tue"`).
8. **Stable IDs:** Teams and players receive UUIDs (`crypto.randomUUID()`), never `teams.length + 1` or name character-code sums.

---

## 5. Security & Authentication

* **Single Real Auth Mechanism:** Firebase Auth (Google Sign-In or Email Sign-In Link) with `request.auth.token.email_verified == true` enforced in Firestore rules for all roles (`super_admin`, `commissioner`, `coach`). No client-side `sessionStorage` email bypass.
* **Server-Enforced Roles:**
  * `super_admin`: email listed in `config/app.superAdminEmails` (or Firebase custom claim `superAdmin == true`).
  * `commissioner`: email exists in `divisions/{id}/members/{email}` (lowercase doc ID matching `data.email`) with `role == 'commissioner'`. Commissioners may manage `coach` members only and cannot demote/remove other commissioners.
  * `coach`: email exists in `divisions/{id}/members/{email}` with `role == 'coach'`.
* **Read Access:**
  * `super_admin` and `commissioner`: read division data in all phases.
  * `coach`: read division data only when `phase == 'drafting'` or (`phase == 'review'` and `coachesCanView == true`).
  * Unauthenticated or unverified users: **denied everywhere**.

---

## 6. Optional Agentic Sidecar (PR #4 — Out of Critical Path)

All AI calls run in a small server-side function (Firebase Function / Cloud Run) so API keys never reach the browser. If AI is unavailable, the draft runs normally.

1. **Smart Sheet / CSV Import Mapper:** Maps arbitrary column layouts and free-text availability/notes into strict typed `Player` / `Team` schemas, presenting a commissioner preview before saving.
2. **Live Scouting Copilot (Read-Only):** Answers natural-language queries (*"Best available catcher who can practice Tuesday"*) via deterministic search tools; any suggested pick renders as a confirmation button that invokes the standard `makePick` command.
3. **Pre/Post-Draft Balance & Constraint Auditor:** Read-only summary of roster parity, position scarcity, and sibling/coach-kid checks.

---

## 7. v2 Pull Request Roadmap

* **PR #1 (`agent:agy` → reviewed by Claude):** `SPEC.md`, `AGENTS.md`, `CLAUDE.md`, `src/v2/core/*` (types, day parser, scoring, `deriveDraft` replay & integrity checks), Vitest unit test suite, `firestore.v2.rules`, GitHub Actions CI.
* **PR #2 (`agent:claude` → reviewed by Antigravity):** Real Firebase Auth (`members/{email}`), `src/v2/data/*` & `src/v2/state/useDraft.ts` (atomic pick/undo/pre-draft/tie-break batches using `picks` + `taken` + `slots`, offline cache, CSV/JSON export), `firebase.json` emulator config, and `@firebase/rules-unit-testing` suite in CI covering all security rule invariants.
* **PR #3 (`agent:agy` → reviewed by Claude):** Reimagined v2 UI (~1,500 lines), unified desktop/mobile `PlayerPool`, direct CSV/XLSX upload + preview, promote `src/v2/*` → `src/{core,data,state,ui}` and `firestore.v2.rules` → `firestore.rules`, remove legacy v1 code and unused dependencies (`@google/genai`, `express`, `dotenv`).
* **PR #4 (Optional):** Server-side agentic sidecar in `functions/` (sheet normalizer, balance auditor, scouting copilot).
