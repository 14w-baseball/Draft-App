# UI mocks (signed off by M)

These are the agreed screens for the v2 AAA build. Under `docs/SPEC.md` (D17–D25), these images are the visual source of truth for S4/S5. Every name and email in them is made up.

`source/` holds the `.dc.html` files the images were rendered from, so you can read exact text, colours and spacing. They need a design-canvas runtime to render, so treat them as a reference, not app code. Don't import them.

| Image | Screen | Who | Notes |
|---|---|---|---|
| `SignIn.png` | Sign in | everyone | D24: Google or emailed link, no passwords. "Not set up yet" for unknown emails. With one role you go straight in; with several you choose each time. Title is "{Season} Draft". |
| `LeagueHQ.png` | League HQ | league admin | D23: one card per division with a 5-stage bar, draft date + coach-lock time, alerts, and several commissioners. League admins listed at the bottom. |
| `TeamsSetup.png` | Teams & coaches | commissioner | D17: entered in the app, with optional spreadsheet import. Teams are "Team N" until after the draft. Coaches are people (name + email). |
| `Main.png` | Tryout list (phone) | evaluator | Names list, offline-safe. Phase 2 (S5b). |
| `PickSkill.png` | Pick a skill (phone) | evaluator | Phase 2 (S5b). |
| `ScoreStation.png` | Score one skill (phone) | evaluator | Phase 2 (S5b). |
| `ScoreWhole.png` | Score every skill at once (phone) | evaluator | Phase 2 (S5b). |
| `ApplyScores.png` | Apply tryout scores | commissioner | D12. Phase 2 (S5b). |
| `EnterScores.png` | Enter missing scores | commissioner | D12. Phase 2 (S5b). |
| `PlayerDetails.png` | Player Details | commissioner | D13: drag to re-rank (raw score kept, adjustment shown), projected round, "Change draft time / Lock now / Start draft". Never locked for commissioners. |
| `PlayerDetailsCoach.png` | Player Details | coach, before the lock | Coaches can suggest changes, not edit them. |
| `PlayerDetailsLocked.png` | Player Details | coach, after the lock | D20: view-only from 24 h before the draft (`coachLockAt`). |
| `DraftBoard.png` | Live draft board | commissioner | D19/D21/D22: teams as columns, rounds as rows. Header rows: Practice day, Team N, coach names (blue on grey). Cells show names only. On-the-clock and on-deck banners. Available players use v1-style cards with a card/list toggle and search, and **no filter chips**. Clicking a card opens details with "Draft to {team}". |
| `CoachView.png` | Live draft board | coach | D21: view only. Own column highlighted. Details have no Draft button. No "My team" panel. |
| `BoardStyles.png` | Board cell style options | — | Design reference only. **A · Grid** was chosen. |
| `source/StageInsideGrid.html` | Live draft board — active round opens in place | commissioner & coach | **Proposal, not signed off.** Selected round expands inside the grid as a full-width Stage band of pick-order diamond cards; other rounds stay as normal rows. Click R1–R11 to open, "↩ Back to live" to return. Current BRAND colours only. Mock for review; no app code. |

**Colours (D25):** navy `#1F3A68` is the main colour. Red `#B22234` is a subtle accent only: the sign-in stripe, the League HQ label, and the on-the-clock banner edge. Green is used only for "OK" ticks.
