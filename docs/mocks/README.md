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
| `source/RoundScreen.html` | Live round screen | commissioner + coach | Agreed design, not built yet. Open it in a browser; it runs on its own with synthetic data. During a round the grid gives way to a round screen: numbered diamond track (picked = navy, on the clock = pulsing green), the team on the clock in the middle ("On the clock · Round N · Pick X of Y", team, practice day), and a two-column pick list at the bottom (number · team · player, On deck / In the hole, no practice days). Between rounds the grid returns with the round card. A Round \| Board switch next to Live lets anyone flip to the grid, per person. Coaches get the same screen, view only, with their team tagged YOU. Grid and Available players stay as they are (list view by default, pinned column header, only player names bold, names never cut off). |

**Colours (D25):** navy `#1F3A68` is the main colour. Red `#B22234` is a subtle accent only: the sign-in stripe, the League HQ label, and the on-the-clock banner edge. Green is used only for "OK" ticks.
