# Agent Collaboration Guide (`AGENTS.md`)

This repository is developed collaboratively by **Antigravity** and **Claude Code** via GitHub Pull Requests.

## Canonical Spec

Read [docs/SPEC.md](docs/SPEC.md) before making architectural or schema changes.

## Commands

```bash
npm run test       # Run Vitest unit tests (src/v2/core)
npm run lint:v2    # Strict TypeScript type-check for src/v2
npm run build      # Production Vite build
```

## Non-Negotiable Invariants

1. **Pure Deterministic Draft Engine:** `src/v2/core/deriveDraft.ts` must have zero Firebase/React/network dependencies. Every rule change requires Vitest unit tests covering normal flow, pre-draft skips, ties, undo, and draft completion.
2. **Never Store Derived Turn State:** Do not persist `currentTurn`, `turnIndex`, or `turnOrder` in Firestore. Always compute them via `deriveDraft`.
3. **No Public Reads on Division Data:** Player documents include minors' PII and `specialNeeds`. Every collection under `divisions/{id}` must require real Firebase Auth (`request.auth != null`) and membership checks in Firestore rules.
4. **No Client-Side AI Keys:** Never expose `GEMINI_API_KEY` or other LLM keys via Vite `define` or `VITE_*` env vars. AI sidecar features must run server-side and never block core draft operations.
5. **Structured Days & Stable IDs:** Use `DayOfWeek` enums (`'MON' | 'TUE' | ...`) for practice/availability conflict checks and UUIDs (`crypto.randomUUID()`) for team/player IDs.
6. **Non-Breaking Transition Until PR #3:** Keep v2 code under `src/v2/` and rules in `firestore.v2.rules` until PR #3 cuts over from v1 cleanly.

## Git & PR Workflow

* Never push directly to `main`. Use one focused feature branch per PR (e.g., `v2/pr1-core-engine`, `v2/pr2-auth-and-hook`, `v2/pr3-v2-ui`).
* Every PR must pass CI (`npm run test`, `npm run lint`, `npm run build`).
* Cross-review rule: PRs authored by Antigravity are reviewed by Claude Code (and vice versa) before merging.
