# 14th Ward Baseball Draft App — v2 Architecture & Specification

> Synthesized from independent codebase reviews by Antigravity and Claude Code.
> This document is the shared source of truth for all v2 pull requests.

## 1. Goals & Non-Negotiable Invariants

1. **Deterministic Draft Core:** All turn order, cumulative score math, tie-breaking, conflict detection, and undo logic live in pure, unit-tested TypeScript (`src/v2/core/`). LLMs are **never** in the critical path of recording a pick.
2. **Database-Enforced Concurrency & Integrity:** No client-side race conditions or duplicate picks. Live picks are numbered `1, 2, 3…` and enforced create-only in Firestore Security Rules alongside a `taken/{playerId}` lock document.
3. **Youth Data Privacy:** Player rosters contain minors' names, evaluations, notes, and `specialNeeds`. **No unauthenticated reads (`allow read: if true`) are permitted anywhere on division data.**
4. **Survives Draft-Night Chaos:** Page refreshes, dropped Wi-Fi (Firestore offline cache + JSON/CSV export), and multiple admins viewing simultaneously all derive the exact same board from the same pick log.
5. **Simplicity:** Target ~1,500–2,000 lines total with the critical draft logic in ~150 lines of 100%-tested pure code.

---

## 2. Firestore Data Model (v2)

Root path per division: `divisions/{seasonId}_{division}` (e.g., `divisions/2026_SPRING_MAJORS`).

```text
config/app                                  { activeSeasonId, superAdminEmails[] }

divisions/{divisionId}                      DivisionConfig (settings, teams[], phase, coachesCanView, tieBreakSeed, tieBreakMode, playersFrozenAt)
divisions/{divisionId}/members/{email}      { email, name, role: 'commissioner' | 'coach', teamId? }
divisions/{divisionId}/players/{playerId}   Player (UUID id, normalized day enums, frozen when phase === 'drafting')
divisions/{divisionId}/preDraft/{slotKey}   PreDraftPick ({ slotKey: `${round}-${teamId}`, round, teamId, playerId, by, at })
divisions/{divisionId}/picks/{n}            LivePick ({ n, round, teamId, playerId, by, at, conflictOverride? })  // n = "1","2","3"...
divisions/{divisionId}/taken/{playerId}     { playerId, source: 'pre_draft' | 'live', pickNumber?, slotKey? }
divisions/{divisionId}/tieBreaks/{key}      TieBreakResolution ({ round, groupKey, orderedTeamIds[], method, resolvedBy, resolvedAt })
```

### Why this schema eliminates v1 bugs
* **No stored `currentTurn`, `turnIndex`, or `turnOrder`:** All turn state is computed by `deriveDraft(config, players, preDraftPicks, livePicks, tieBreaks)`.
* **No double-picks or duplicate players:** Writing live pick `n` atomically creates `picks/{n}` and `taken/{playerId}`. Firestore rules forbid updating existing `picks/{n}` or `taken/{playerId}`, so the second concurrent admin's write is rejected cleanly by the database.
* **Persistent, multi-admin Undo:** Deleting only the newest live pick `picks/{maxN}` + its matching `taken/{playerId}` cleanly rolls back across every open browser and survives refreshes. Pre-draft coach's kids live in `preDraft/` and can never be accidentally undone during a live draft.
* **Clean pre-draft editing:** During `setup` and `review`, commissioners can freely add, move, or remove `preDraft/{slotKey}` assignments. Once `phase` flips to `drafting`, `players/` and `preDraft/` are frozen by security rules.

---

## 3. Draft Rules & Derived State (`deriveDraft`)

1. **Phases (4 stages):** `setup` → `review` → `drafting` → `complete`.
   * Coach visibility during `review` is a boolean `coachesCanView` on `DivisionConfig` rather than a separate phase.
2. **Projected Rounds:** Players are ranked descending by `overall` (tie-broken by name). Projected round is `Math.floor(rankIndex / teams.length) + 1` (dividing by **team count**, not `rounds`).
3. **Cumulative Team Score Entering Round `r`:**
   * Sum of `player.overall` for every player already committed to that team entering Round `r`: all `preDraftPicks` for that team **plus** all `livePicks` for that team in rounds `< r`.
   * Scores are rounded to 2 decimal places (`Math.round(sum * 100)`) before comparison to avoid IEEE-754 float drift breaking ties incorrectly.
   * Lowest cumulative score picks first.
4. **Pre-Draft Slot Skipping:**
   * If a team already has a pre-draft pick in Round `r`, that team does not make a live pick in Round `r` and is excluded from Round `r`'s live turn order.
5. **Tie-Breaking (Zero Skipped Teams):**
   * Tied teams within Round `r`'s participating teams are grouped by exact rounded score.
   * Every tied group is **expanded into individual team IDs** in order so every tied team makes a pick in Round `r`.
   * **Mode `'seeded'` (default):** Deterministic hash of `${tieBreakSeed}:${round}:${teamId}` settles ties immediately without blocking popups.
   * **Mode `'live_flip'` (optional):** If a tied group has no matching `TieBreakResolution` yet, `deriveDraft` returns `pendingTie` and `nextTurn: null` so **all connected admin screens** display the tie-break prompt. Once resolved and persisted to `tieBreaks/{key}`, all screens advance in sync.
6. **Practice-Day Conflict Detection:**
   * Both `team.practiceDays` and `player.unavailableDays` are normalized to `DayOfWeek[]` (`'MON' | 'TUE' | 'WED' | 'THU' | 'FRI' | 'SAT' | 'SUN'`).
   * Conflicts are computed by exact set intersection (`getPracticeConflicts`), eliminating substring bugs (`"Tuesday"` vs `"Tue"`).
7. **Stable IDs:** Teams and players receive UUIDs (`crypto.randomUUID()`), never `teams.length + 1` or name character-code sums.

---

## 4. Security & Authentication

* **Single Real Auth Mechanism:** Firebase Auth (Google Sign-In or Email Sign-In Link) for all roles (`super_admin`, `commissioner`, `coach`). No client-side `sessionStorage` email bypass.
* **Server-Enforced Roles:**
  * `super_admin`: email listed in `config/app.superAdminEmails` (or Firebase custom claim).
  * `commissioner`: email exists in `divisions/{id}/members/{email}` with `role == 'commissioner'`.
  * `coach`: email exists in `divisions/{id}/members/{email}` with `role == 'coach'`.
* **Read Access:**
  * `super_admin` and `commissioner`: read division data in all phases.
  * `coach`: read division data only when `phase in ['drafting', 'complete']` or (`phase == 'review'` and `coachesCanView == true`).
  * Unauthenticated users: **denied everywhere**.

---

## 5. Optional Agentic Sidecar (PR #4 — Out of Critical Path)

All AI calls run in a small server-side function (Firebase Function / Cloud Run) so API keys never reach the browser. If AI is unavailable, the draft runs normally.

1. **Smart Sheet / CSV Import Mapper:** Maps arbitrary column layouts and free-text availability/notes into strict typed `Player` / `Team` schemas, presenting a commissioner preview before saving.
2. **Live Scouting Copilot (Read-Only):** Answers natural-language queries (*"Best available catcher who can practice Tuesday"*) via deterministic search tools; any suggested pick renders as a confirmation button that invokes the standard `makePick` command.
3. **Pre/Post-Draft Balance & Constraint Auditor:** Read-only summary of roster parity, position scarcity, and sibling/coach-kid checks.

---

## 6. v2 Pull Request Roadmap

* **PR #1 (Antigravity → reviewed by Claude Code):** `SPEC.md`, `AGENTS.md`, `CLAUDE.md`, `src/v2/core/*` (types, day parser, scoring, `deriveDraft`), Vitest test suite, `firestore.v2.rules`, GitHub Actions CI.
* **PR #2 (Claude Code → reviewed by Antigravity):** Real Firebase Auth (`members/{email}`), `useDraft(divisionId)` hook (atomic pick/undo/pre-draft/tie-break transactions, offline cache, CSV/JSON export).
* **PR #3 (Antigravity → reviewed by Claude Code):** Reimagined v2 UI (~1,500 lines), unified desktop/mobile `PlayerPool`, direct CSV/XLSX upload + preview, promote `firestore.v2.rules` → `firestore.rules`, remove legacy v1 code and unused dependencies (`@google/genai`, `express`, `dotenv`).
* **PR #4 (Optional):** Server-side agentic sidecar (sheet normalizer, balance auditor, scouting copilot).
