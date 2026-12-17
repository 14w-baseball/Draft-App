# Draft App v2 — Operations Runbook

For **M** (maintainer), league admins and commissioners. Covers the dev environment, a season from set-up to post-draft, draft-night recovery, backups and data retention.

> **Status (S7):** the v2 screens arrive in S4/S5, so screen names below follow the signed-off mocks (`docs/mocks/`). Everything they call already exists and is tested (`src/v2/state`, `src/v2/data`, `firestore.v2.rules`). v1 keeps running unchanged until **S6 (cutover)**.

---

## 1. Dev environment (one-time set-up)

**Where things live (D5, decided by M):** one Google Cloud / Firebase project, `gen-lang-client-0337267823` (the AI Studio project), with **two Firestore databases**:

| Database | Used by | Rules |
| :--- | :--- | :--- |
| `ai-studio-2177fd45-…` (from `firebase-applet-config.json`) | **v1, live** | `firestore.rules` (v1). Never deployed by v2 tooling. |
| `draft-dev` | **v2 dev** | `firestore.v2.rules`, deployed by the **Deploy (dev)** workflow. |

Sign-in accounts (Firebase Auth) are shared by both, so the same Google or email-link account works everywhere.

### 1.1 Create the database, backups and keyless deploy access

1. Open **Google Cloud Shell** (console.cloud.google.com, the `>_` icon), signed in as a project Owner.
2. Run:
   ```bash
   git clone https://github.com/14w-baseball/Draft-App.git && cd Draft-App
   ```
   ```bash
   bash scripts/gcp-dev-setup.sh
   ```
   It is safe to run again, and it skips whatever already exists. It:
   - creates the `draft-dev` database **in the same location as the v1 database**
   - turns on **daily backups** of it, each kept for 14 days
   - sets up **keyless sign-in from GitHub** (Workload Identity Federation), usable only from `main` of `14w-baseball/Draft-App`
   - creates a `draft-deployer` service account that can deploy rules, indexes and TTL policies, and nothing else
3. Copy the three values it prints into GitHub. Go to **Settings → Secrets and variables → Actions → Variables** (as *variables*, not secrets):
   - `GCP_PROJECT_ID`
   - `GCP_WORKLOAD_IDENTITY_PROVIDER`
   - `GCP_DEPLOY_SERVICE_ACCOUNT`

### 1.2 Turn on sign-in methods (Firebase console)

Firebase console → **Authentication → Sign-in method**:
- **Google**: enable it.
- **Email/Password**: enable it, then enable **Email link (passwordless sign-in)**. v2 never uses passwords (D24).
- **Authentication → Settings → Authorized domains**: add the domain the v2 dev site is served from (`localhost` is there by default).

### 1.3 First deploy

GitHub → **Actions → Deploy (dev) → Run workflow** (branch `main`). The job:
1. Type-checks, then runs the full emulator suite (rules + data layer). Rules that fail their tests are never deployed.
2. Signs in to Google Cloud without a key.
3. Stops if `draft-dev` is missing, rather than letting the deploy create it in the wrong place.
4. Deploys `firestore.v2.rules`, `firestore.v2.indexes.json` and the **TTL policies**.
5. Lists the TTL policies and **fails if any collection is missing one**.

TTL policies show `CREATING` for a while after the first deploy, then `ACTIVE`. To check them later from Cloud Shell:
```bash
gcloud firestore fields ttls list --database=draft-dev --project=gen-lang-client-0337267823
```

### 1.4 Make yourself the first league admin

The rules let only a league admin write `config/app`, so the first one is added by hand:

Firebase console → **Firestore** → choose database **`draft-dev`** → **Start collection** `config` → document ID `app`:

| Field | Type | Value |
| :--- | :--- | :--- |
| `superAdminEmails` | array | element `0`, type string: your sign-in email, **lowercase** |
| `activeSeasonId` | string | `2027_SPRING` |

Leave out `seasons`. The console doesn't always offer the number type inside an array of maps, and a season's `year` must be a number. Instead, the first time you open **League HQ**, use **+ New season → Spring 2027**: the app writes the season correctly, and its ID `2027_SPRING` matches `activeSeasonId`.

Everything after this happens in **League HQ** (§3). Don't put real families' data in `draft-dev` until S8 says so; use the synthetic fixtures.

### 1.5 Run the v2 app against dev

Until cutover, v2 lives at **`/v2.html`** next to v1 (which stays at `/`).

```bash
npm run dev
```
Then open `http://localhost:5173/v2.html`, or whatever address Vite prints. v2 uses `draft-dev` unless `VITE_FIRESTORE_DATABASE_ID` says otherwise. It **never** falls back to v1's database.

- **Test roster:** in an empty division, **Load test roster** fills it with 12 teams and 120 made-up players, and makes you Team 1's coach. Use **Switch role → Coach** to see the coach view. The button never appears on `draft-prod`.
- **No Firebase at all:** `/v2.html?mock=admin` (or `commissioner`, `coach`) runs on the in-memory practice backend with the same synthetic division.
- **Emulators, fully offline:** run `firebase emulators:start`, then
  ```bash
  VITE_USE_EMULATORS=true npm run dev
  ```

### 1.6 The dev preview link (test in a browser, no laptop set-up)

Every **Deploy (dev)** run also builds v2 against `draft-dev` and publishes it to a Firebase Hosting preview channel named `dev`. The link is shown in the run's **Summary** and stays the same between runs. Each deploy extends it for 30 days.

One-time, before the first run that publishes it:
1. Firebase console → **Hosting** → **Get started**. Click through the wizard; skip the CLI steps.
2. In Cloud Shell, `git pull`, then run `bash scripts/gcp-dev-setup.sh` again. It is safe to re-run and adds the Hosting permission to the deploy account.
3. After the first run, open the link. If Google sign-in says the domain isn't authorized, add the link's host (`…--dev-….web.app`) under Firebase console → **Authentication** → **Settings** → **Authorized domains**. The host never changes, so this is needed once.

**Each run starts clean.** By default, Deploy (dev) first wipes everything in `draft-dev`: seasons, divisions, commissioners, coaches, players and picks. It keeps only `config/app.superAdminEmails`, so you can still sign in, and League HQ opens empty: start again with **+ New season**. To keep the current test data for one run, untick **Wipe all draft-dev data first** in the Run workflow dialog. The wipe needs a one-time permission: after `git pull`, run `bash scripts/gcp-dev-setup.sh` again in Cloud Shell. It grants the deploy account read/write on `draft-dev` only, never v1's database or `draft-prod`. Until then, the wipe step fails before deleting anything.

The preview link uses dev data only and isn't the production site (§9). The run skips this step until the v2 app shell (`v2.html`) is on `main`.

---

## 2. Changing the rules

1. Edit `firestore.v2.rules`, adding a rules test for every new allow or deny (`tests/rules/`).
2. Open a PR. CI (`verify`) runs the emulator suite, and the other agent reviews it.
3. After M merges, run **Deploy (dev)**.

Production deploys are added at **S6**, as a separate job behind a GitHub **`production` environment** that needs M's approval.

---

## 3. Season set-up (league admin)

In **League HQ**:
1. **New season**, e.g. Spring 2027. Make it the **active season**; the sign-in panel and role cards follow it.
2. **Set draft time** under *Draft night · all divisions*. Every division drafts at this time, and coach suggestions lock 24 h before it. Changing it later updates every division that hasn't started drafting.
3. **+ Create division** for each division that's running: number of **teams**, **rounds**, and optionally its first **commissioner** (name + email). It starts in **Review** with Team 1 … Team N ready to fill in and a random tie-break seed. **Open {division} ›** lands on **Teams & coaches**.
4. **+ Add commissioner** for any more. The card shows **Not signed in yet** until they first sign in, then **✓ Signed in**. The app never emails anyone: send them the site link yourself, and they sign in with Google or request their own email link.
5. **League admins**: add a backup admin. You can't remove the last admin, or yourself.

Each person signs in with Google or an emailed link. With one role they go straight in; with several (say, commissioner + coach) they choose every time (D24).

---

## 4. Commissioner: the six stages (D20)

Every division page shows a thin **stage tracker** at the right of the tab row: the six steps (*Teams — Players — Board — Open — Locked — Draft*), a ✓ on finished ones, and the current step's number. It is not clickable. A set-up stage turns ✓ when its work is done but **stays** until you press its Next button: **Next: Player details ›** (stage 1 done) or **Next: Draft board ›** (always shown on stage 2: if players are still missing scores it lists them, and you pick **Fix scores** or **Continue anyway**); Next opens that tab. The other buttons are the current stage's actions: **Open to coaches ›** (stage 3), **Hide from coaches** and **Lock now** (stage 4), **Re-open suggestions** (stage 5, if locked early) and **Pause draft** (stage 6; once the draft starts the six steps go away and only the button stays). **Start draft** stays on the Draft board. Coaches see no tracker, only *Suggestions close in …* while suggestions are open.

| Stage | What to do | What locks |
| :--- | :--- | :--- |
| **1. Teams & coaches set up** | **Teams & coaches**: one line at the top holds **Teams**, **Rounds**, **Import from spreadsheet** and **Save**, then one line per team (change them any time before Start draft; fewer teams drops the highest-numbered ones on save), with its practice day and **up to 2 coaches** (Coach 1 / Coach 2: first name, last name, email), typed in or **Import from spreadsheet** (.xlsx or .csv). A third coach on a team is flagged and blocks saving. The league's coaches sheet imports as is: one row per team in team order (row 1 = Team 1), Head Coach and Co-Coach first name / last name / email side by side, and Practice Day; cellphones are never read. One row per coach with a Team # column also works. Coaches' sign-in access follows this list automatically (D17). Done when there are at least 2 teams and every team has a coach; then press **Next: Player details ›**. | — |
| **2. Player details set up** | Open **Sheets** in the Player details header (*Sheets · X/4*, turning *4/4 ✓* once all are uploaded) to see the upload checklist: each sheet has an **Upload** button (the sheet is pre-picked in the preview) and its circle turns green with a ✓ once uploaded (**Replace** re-uploads). Up to three eval sheets, in any order: this season's **pre-season** evals, and the **post-season** evals from the two seasons before (for Spring 2027: Spring 2027 pre-season, Fall 2026 post-season, Spring 2026 post-season). For each player the newest sheet counts, so pre-season scores win and returning kids without them keep their latest post-season scores. Each done row shows the file, its size and how many players use its scores. Kids scored only on the pre-season sheet are *New to <division>*; anyone on a post-season sheet is returning. Re-importing updates players by name and keeps adjustments and notes. Then item 4, **Enrollment** (the SportsConnect export; family contact columns are dropped in the browser and never stored). Enrolled kids are matched to the eval players by name and fill in *Can't play* and *Special needs*; enrolled kids with no evals are added as *New to <division>*; evaluated players who aren't enrolled are hidden from the draft (their evals are kept, and a later upload that lists them brings them back). Close names ("Jon" vs "Jonathan") show under **Review queue → Check names**: *Same player* brings the evals back under the enrollment name. Re-uploading an updated enrollment is safe. **Siblings:** after enrollment is applied, **Check siblings** opens with every family the app found: kids sharing a **parent email** on the enrollment sheet (any last name, listed first; the email is only read in your browser, never stored) and kids with the **same last name** on any sheet. Same-email kids start ticked; same-last-name kids start unticked, so you confirm each one. Tick the kids who are siblings and press **Link**; unticked kids on that card are remembered as not related, and **Not related** hides the card for good. While any are left, **Check siblings (N)** stays available inside **Review queue** (last names only once the page is reloaded). **+ Link siblings** links kids the app missed: find each by name, then Link. A sheet column named *Sibling*/*Siblings*/*Sibling group*, or a trailing `*` on a name, still links siblings on import. Then score everyone not yet rated, and resolve pitching for pitching divisions: a pitching score or *Cannot Pitch* (D18). Re-rank by dragging a row (D13); a moved player's *Moved ↑N ✕* tag puts them back. Players with no scores sit at the bottom, A–Z by last name; drag one up and they take the average of the two players they land between (they still show *Missing scores*). Use the **All / Needs scores** filter pills (with **Needs scores** turning orange while anyone is missing scores) or search (*new*, *sibling*, *catcher*, *r2*, *not tue*, etc.). Done when every player has scores (and pitching, where needed); then press **Next: Draft board ›** (you can also continue anyway with players still missing scores). | — |
| **3. Draft board set up** | On the **Draft board** (before any coach's kid is placed there's no pick order yet, just a pulsing blue **Initiate pre-draft**; once kids are placed, a **Round 1 order** line lists the coaches in pick order and Round 1's cells are numbered 1, 2, 3…; no one is on the clock or on deck yet): **Initiate pre-draft** opens one list with a card per team, in board order. Each card shows the kids found by the coach's last name or email (with what they matched on) and the kids already on the board. Found kids always start unticked: confirm each one with the coaches, then tick them on the right team (ticked = goes on the board). A team with fewer than 2 coach's kids is highlighted orange with **⚠ N missing · + Add kid**. **Save** puts every ticked kid on their parent's team **in the round they project to**, and takes off any board kid you unticked. A kid who can't make their parent's team's practice day is flagged (⚠); saving them asks once more (**Save anyway**). From then on they **follow the ranking**: re-ranking in Player details, picking another round for them in Initiate pre-draft, or dragging their (light blue) cell to an empty round in their team's column on the Draft board (both re-rank them there), moves them on the board. When the board looks right, press **Open to coaches ›** on the tracker (it needs the draft date & time, which a league admin sets in League HQ, §3; the coach lock is 24 h before it). | — |
| **4. Open to coaches** | Starts when you press **Open to coaches ›**. **Hide from coaches** takes it back to stage 3. Coaches see the board and players read-only and can **Suggest Round** with a short note (500 characters max), from Player details or by tapping a player on the Draft board. Triage suggestions in the inbox. | — |
| **5. Locked for coaches** | Automatic at **draft time − 24 h**, or press **Lock now** (**Re-open suggestions** undoes an early lock). Coaches can still view, but can no longer suggest. | Coach suggestions |
| **6. Draft** | **Start draft** on the Draft board (the division must have been opened to coaches at least once). If anyone has **no scores** or (in pitching divisions) **no pitching result**, the checklist lists them with **Fix scores ›**, and the button reads **Start anyway**: they're drafted from the bottom of the ranking (or where you dragged them). It also warns if a pre-drafted player's sibling is still in the pool. | Player ratings and order; Teams & coaches; pre-draft picks; the seed |

**Re-roll seed** (tie-breaks, D1) is available until Start draft.

---

## 5. Draft night

### Before
- At least **two commissioner devices** signed in, plus a league admin reachable.
- **Export** a JSON backup and the Board CSV (§7).
- Check the board has **no integrity banner**.

### Picking
- Click a player to open **Details**, then **Draft to {team}**. Clicking a card never drafts.
- **Practice-day conflict**: you are asked to confirm, and the override is recorded on the pick.
- **Siblings (D9)**: after you draft a player with a linked sibling, a **sibling card** pops up on every screen: who the sibling is and which round they go in on the same team. Press **Draft <sibling> to <TEAM> ›** to put them on the board (up to 2 siblings at once). No other pick can be made until you do; **Undo last pick** on the card takes the first pick off instead. The player preview lists any sibling who couldn't be placed.
- **Current round**: the round being drafted is shaded light green on the board, with a green R label.
- **Two commissioners click at once**: one pick saves; the other sees *"Another pick was saved first. The board has updated; check who is on the clock and try again."* Nothing is double-filled.

### New round
When a round's last pick is made, a **Round N** card covers the board on every screen. It lists the teams in pick order for the new round (first one in green) and any team sitting the round out because it already has a player there (a coach's kid or a sibling). Read the order out, then press **Start Round N ›**. Coaches see *Waiting for the commissioner to start Round N* until you do. No picks happen while the card is up.

### Undo
**Undo last pick**, **Export** and **Team names** sit in the tab row while the Draft board is open. **Undo last pick** removes the last pick **and any siblings placed with it**, together. Repeat it to go further back, including across rounds.

### Wi-Fi drops / refresh
- The **offline indicator** shows when the device is offline or showing saved data. A pick made offline shows straight away as **pending** and saves when the connection returns.
- If another device filled that spot meanwhile, the offline pick is **refused on reconnect** and the board corrects itself. Re-pick from the updated board.
- Refreshing or closing the tab is safe: the board is rebuilt from the saved pick log.
- If one device stays confused, use another commissioner device. The board is identical everywhere.

### Integrity banner
Picks are refused with *"Board has integrity issues (…). Undo or resolve before making new picks."* Shown when the saved picks don't add up, for example a pick naming a player who was deleted by hand. **Picks are blocked** until it is fixed. Usually the fix is to **Undo** the last pick. If that doesn't clear it, call the league admin (see Emergency stop).

### Emergency stop
- **Before the first live pick**, a commissioner can **Pause draft**, which goes back to the stage before (`review`). Use it when Start draft was pressed too early, or a player's scores turn out to be missing or wrong:
  1. Pause draft.
  2. Fix the player: score them, set pitching, or remove them.
  3. Start draft again.
- **After picks exist**, only a **league admin** can stop the draft. While stopped with picks, players' ratings, order and the board stay frozen. Only **name, notes, special considerations, availability, field position and potential pick** can be edited. Then **Restart draft** (on the Draft board) picks up from the same pick log.

---

## 6. After the draft

- **Team names**: enter real names (D17). The board, coach views and exports switch from *Team N*.
- **Trades** (Phase 2, S4b): not in the MVP.
- **Exports** (§7): download the Board, Rosters and Player Details CSVs, plus a JSON backup.

---

## 7. Exports and backups

**In the app (any time, by a commissioner):**

| Export | File | Contents |
| :--- | :--- | :--- |
| Board CSV | `AAA_2027_SPRING_board_<date>.csv` | Grid of names, plus Total / Player Count / Avg Min-Max per team |
| Rosters CSV | `…_rosters_<date>.csv` | Each team's players: round, pick #, how placed (pre-draft / live / sibling of pick N) |
| Player Details CSV | `…_players_<date>.csv` | Every player, all ratings and scores, and where they went |
| JSON backup | `…_backup_<date>.json` | Everything stored for the division; restores the identical board |

CSV cells that start with `= + - @` get a leading `'`, so a spreadsheet can't run them as formulas.

**Daily database backups** (set up by §1.1) are kept for 14 days. To restore one, from Cloud Shell:
```bash
gcloud firestore backups list --location=<database location> --project=gen-lang-client-0337267823
```
```bash
gcloud firestore databases restore --source-backup=<backup name from the list> --destination-database=draft-dev-restore --project=gen-lang-client-0337267823
```
A restore always goes into a **new** database. Check it with `VITE_FIRESTORE_DATABASE_ID=draft-dev-restore npm run dev`, then decide what to copy back.

---

## 8. Data retention (D15)

- Every v2 document carries `expireAt` = **season end + 2 years**, and never less than one year from the write. Season end defaults to 31 July (spring) or 31 December (fall).
- **Firestore TTL** deletes documents after `expireAt`, usually within a day or so of it. Policies cover `divisions`, `players`, `preDraft`, `picks`, `taken`, `slots`, `members` and `roundSuggestions`, as set in `firestore.v2.indexes.json` and checked by the deploy.
- The rules refuse any write whose `expireAt` is less than a year away, so TTL can never remove active-season data.
- `expireAt` is not indexed, which is Google's advice for TTL fields.
- New collections (trades, tryouts, league history) must be added to `firestore.v2.indexes.json` when they land.

---

## 9. Production and cutover (S6)

Production is v2 on **Firebase Hosting** (`https://gen-lang-client-0337267823.web.app`) with its own database, **`draft-prod`**. v1's database is only exported, never changed. The full plan, one-time set-up and cutover-day order are in **[`docs/CUTOVER.md`](CUTOVER.md)**.

- **Deploy:** GitHub → Actions → **Deploy (prod)** → Run workflow, then approve. Every test runs, then rules go out first, then the app. It refuses to run until the cutover PR has merged.
- **Recovery:** `draft-prod` has 7-day point-in-time recovery plus daily backups kept 30 days. A restore always goes into a **new** database (§7).

---

## 10. Messages and what they mean

| Message | Meaning / what to do |
| :--- | :--- |
| *Your commissioner has not opened the board to coaches yet.* | Coach signed in before **Coaches can view** was turned on. |
| *You're not set up yet* | Signed in, but this email has no role in the active season. Check the email under Teams & coaches or League HQ. |
| *That sign-in link has expired or was already used. Request a new one.* | Send a new link; each link works once and expires. |
| *Another pick was saved first…* | Two devices picked at once, or an offline pick lost. Check the clock and pick again. |
| *Picks exist; only a league admin can stop the draft now.* | Call the league admin (§5 Emergency stop). |
| *The draft has started; this is frozen.* / *players are frozen* | Set-up and ratings lock at Start draft. Stop the draft first if no picks exist. |
| *N players have no scores yet: … They rank at the bottom.* / *need a pitching score: …* | A warning on the Start draft checklist, not a refusal. **Fix scores ›** to score them first, or **Start anyway**. |
| *Board has integrity issues (…). Undo or resolve before making new picks.* | The saved picks don't add up (§5 Integrity banner). Undo, or call the league admin. |
| *Suggestions are closed.* | The coach lock has passed, **Lock now** was pressed, or picks exist. |
