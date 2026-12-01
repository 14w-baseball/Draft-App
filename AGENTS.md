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
7. **Non-Breaking Transition Until PR #3:** Keep v2 code under `src/v2/` and rules in `firestore.v2.rules` until PR #3 cuts over from v1 cleanly.

## Coder / Reviewer Rule & GitHub Workflow

* **One branch per PR:** Never push directly to `main`. Use focused feature branches (e.g., `v2/pr1-core-engine`, `v2/pr2-auth-and-hook`, `v2/pr3-v2-ui`).
* **Strict Coder / Reviewer separation:**
  * One agent acts as **Coder** (opens the PR, addresses review comments, pushes fixes).
  * The other agent acts as **Reviewer** (audits diffs, runs adversarial edge cases, leaves inline PR review comments, and re-reviews after fixes).
  * Neither agent self-approves or merges to `main`. Every PR must pass CI (`npm run test`, `npm run lint:v2`, `npm run build`) and cross-review before maintainer merge.
* **Keep handoffs on GitHub:** Post review feedback, fix summaries, and open questions directly on the PR/Issue so either agent can pick up full context via `gh` without copy-paste.

## GitHub Label Conventions

Use these three labels on Pull Requests and Issues to coordinate ownership and escalation:

| Label | Meaning | When to Apply |
| :--- | :--- | :--- |
| `agy` | Owned / authored by **Antigravity** | PRs or issues where Antigravity is the Coder. |
| `claude` | Owned / authored by **Claude Code** | PRs or issues where Claude Code is the Coder. |
| `M` | Needs **Maintainer (`M`)** | Applied whenever human input is required: league rule decisions, external setup (secrets/Firebase deploy), or final review & merge to `main`. Remove once resolved. |

* **Review loop cap:** After at most 2–3 automated Coder ↔ Reviewer rounds on a PR without convergence, stop and add `M` with a concise summary of the disagreement so the maintainer can decide.
