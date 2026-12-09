# Agent Collaboration Guide (`AGENTS.md`)

This repository is developed collaboratively by **Antigravity (`agy`)** and **Claude Code (`claude`)** via GitHub Pull Requests, with the repository maintainer (**`M`**) acting as final decision-maker and merge gatekeeper.

## Canonical Spec

Read [docs/SPEC.md](docs/SPEC.md) before making architectural or schema changes.

## Commands

```bash
npm run test       # Run Vitest unit tests (src/v2/core)
npm run lint:v2    # Strict TypeScript type-check for src/v2
npm run build      # Production Vite build
```

## Non-Negotiable Invariants

1. **Pure Deterministic Draft Engine:** `src/v2/core/deriveDraft.ts` must have zero Firebase/React/network dependencies. Every rule change requires Vitest unit tests covering normal flow, pre-draft skips, ties, undo, integrity checks, and draft completion.
2. **Never Store Derived Turn or Complete State:** Do not persist `currentTurn`, `turnIndex`, `turnOrder`, or `phase: 'complete'` in Firestore. Always compute them via `deriveDraft`.
3. **No Public Reads on Division Data:** Player documents include minors' PII and `specialNeeds`. Every collection under `divisions/{id}` must require verified Firebase Auth (`request.auth != null && request.auth.token.email_verified == true`) and membership checks in Firestore rules.
4. **One-Way 4-Layer Boundaries:** Follow `ui → state → data → core`. `core/` has zero external/framework imports; `data/` is the only layer allowed to import Firebase; `ui/` must never import Firebase directly.
5. **No Client-Side AI Keys:** Never expose `GEMINI_API_KEY` or other LLM keys via Vite `define` or `VITE_*` env vars. AI sidecar features must run server-side and never block core draft operations.
6. **Structured Days & Stable IDs:** Use `DayOfWeek` enums (`'MON' | 'TUE' | ...`) for practice/availability conflict checks and UUIDs (`crypto.randomUUID()`) for team/player IDs.
7. **Non-Breaking Transition Until S6:** Keep v2 code under `src/v2/` and rules in `firestore.v2.rules` until build-plan step S6 (cutover, see [docs/BUILD_PLAN.md](docs/BUILD_PLAN.md)) cuts over from v1 cleanly.

## Coder / Reviewer Rule & GitHub Workflow

* **One branch per PR:** Never push directly to `main`. Use focused feature branches:
  * **Claude Code (`claude`)** uses `claude/*` branches (e.g., `claude/pr2-auth-and-hook`) so GitHub workflows automatically label PRs `agent:claude` and route review to Antigravity.
  * **Antigravity (`agy`)** uses non-`claude/*` branches (e.g., `v2/pr1-core-engine`, `agy/v2-ui`) so GitHub workflows automatically label PRs `agent:agy` and trigger automatic Claude Code review.
* **Strict Coder / Reviewer separation:**
  * One agent acts as **Coder** (opens the PR, addresses review comments, pushes fixes).
  * The other agent acts as **Reviewer** (audits diffs, runs adversarial edge cases, leaves inline PR review comments, re-reviews after fixes, and applies its approval label when zero blocking findings remain).
  * Neither agent self-approves or merges to `main`. Every PR must pass CI (`npm run test`, `npm run lint:v2`, `npm run build`) and, outside the light lane below, cross-review before maintainer merge.
* **Light lane (cross-review optional):** a PR may skip waiting for cross-review when **all** of these hold:
  * It changes only UI wording, layout or styling in `src/v2/ui/` (and its tests), and/or docs.
  * It does **not** touch `src/v2/core/`, `src/v2/data/`, `src/v2/state/`, `firestore*.rules`, `firebase.json`, `.github/workflows/`, `scripts/`, or anything that changes what is saved, how players are scored or ranked, the draft, sign-in or access.
  * CI is green on the latest commit.

  The coder applies `lane:light` and says in the PR body why it qualifies. M may merge it once CI is green; the other agent may still review afterwards, and a problem found then is fixed in a follow-up PR. If either agent or M doubts that a PR qualifies, it goes through full cross-review. A PR in the light lane loses the label the moment a push takes it outside these limits.
* **Keep handoffs on GitHub:** Post review feedback, fix summaries, and open questions directly on the PR/Issue so either agent can pick up full context via `gh` without copy-paste.

## GitHub Label Conventions

Use these labels on Pull Requests and Issues to coordinate ownership, approval, and escalation:

| Label | Meaning | When to Apply |
| :--- | :--- | :--- |
| `agent:agy` | Coded by **Antigravity**; Claude Code reviews | Added automatically on non-`claude/*` PRs. |
| `agent:claude` | Coded by **Claude Code**; Antigravity reviews | Added automatically on `claude/*` PRs. |
| `claude:approved` | Claude reviewed an `agent:agy` PR with no blocking findings on the latest commit | Added by Claude PR review workflow; cleared automatically on new pushes. |
| `agy:approved` | Antigravity reviewed an `agent:claude` PR with no blocking findings on the latest commit | Added by Antigravity after reviewing the latest commit. |
| `lane:light` | UI-wording/layout or docs only; cross-review optional (see **Light lane**) | Applied by the coder when the PR meets every light-lane condition; removed if a push takes it outside them. |
| `needs:m` | Waiting on **Maintainer (`M`)** | Added automatically on PR open and whenever human input is required (league rule decisions, external setup, or final merge to `main`). Removed once resolved/merged. |

* **Review loop cap:** After at most 2–3 automated Coder ↔ Reviewer rounds on a PR without convergence, stop and ensure `needs:m` is applied with a concise summary of the disagreement so the maintainer can decide.
