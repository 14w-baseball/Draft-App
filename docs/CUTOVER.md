# Cutover (S6): v1 → v2 in production

The plan for switching the league from v1, published from AI Studio, to v2 on Firebase Hosting. When it's done, the app no longer depends on AI Studio; AI Studio only created the Google Cloud project, which stays.

**Shape (D4, D5, as recommended; M to confirm):**
- v2 production gets **its own new database, `draft-prod`**. v1's database is never changed, only exported, so v1 stays a working fallback until M retires it.
- **Start fresh (D4):** v1 data isn't migrated. Commissioners re-import from the season's eval sheets, as in dev. A full **v1 export** is archived first, in a private bucket whose files delete themselves after 2 years (D15).
- The app is served by **Firebase Hosting** at `https://gen-lang-client-0337267823.web.app`. A custom domain can be added later in the Firebase console.
- Each production deploy waits for **M's approval** in GitHub.

---

## A. One-time set-up (any time before cutover day)

1. **Google Cloud Shell**, signed in as a project Owner:
   ```bash
   cd Draft-App && git pull && bash scripts/gcp-prod-setup.sh
   ```
   This creates `draft-prod` next to v1's database, with delete protection, 7-day point-in-time recovery and daily backups kept 30 days. It also creates the private archive bucket, and lets the deployer account publish Hosting.
2. **GitHub → Settings → Environments → New environment** named `production`:
   - **Required reviewers:** add yourself.
   - **Deployment branches and tags:** *Selected branches* → add `main`.
3. **Firebase console → Build → Hosting → Get started.** Click through the wizard and skip its CLI steps; this only turns Hosting on.
4. **Firebase console → Authentication → Settings → Authorized domains:** check that `gen-lang-client-0337267823.web.app` is listed. Firebase normally adds it; if not, add it. Add any custom domain here too.

## B. The cutover PR (`claude/s6-cutover`; needs S4 + S5 merged and E2E green)

Code:
- [ ] Move `src/v2/{core,data,state,ui}` → `src/{core,data,state,ui}`, and the v2 entry point → `src/main.tsx`.
- [ ] Rename `firestore.v2.rules` → `firestore.rules` and `firestore.v2.indexes.json` → `firestore.indexes.json`, replacing v1's. Update `firebase.json`, `vitest.rules.config.ts` and `tests/`.
- [ ] Set `firestoreDatabaseId` in `firebase-applet-config.json` to `draft-dev`, so local `npm run dev` can never reach production. The prod build passes `VITE_FIRESTORE_DATABASE_ID=draft-prod`.
- [ ] Merge `tsconfig.v2.json` into `tsconfig.json`; `lint:v2` → `lint`. Update `scripts/check-layers.mjs`, `ci.yml` and `deploy-dev.yml` to match.

Delete v1:
- [ ] Code: `src/App.tsx`, `src/components/`, `src/hooks/`, `src/services/`, `src/lib/`, `src/constants/`, `src/types.ts`, plus `src/index.css` unless v2 uses it.
- [ ] Files: `firebase-blueprint.json`, `metadata.json` (AI Studio's manifest), `billboard_mockup.svg`, `public/mockup.html`.
- [ ] `vite.config.ts`: drop the `GEMINI_API_KEY` define and the AI Studio HMR note.
- [ ] `.env.example`: keep only the `VITE_*` settings v2 reads.
- [ ] `index.html`: replace the Cloud Run `og:image` / `twitter:image` URLs with the new site's.
- [ ] Dependencies: remove `@google/genai`, `express`, `@types/express`, `dotenv`, and any of `motion`, `papaparse`, `xlsx`, `tsx`, `esbuild`, Tailwind that nothing imports after S5. Check each with `grep`. Rename the package from `react-example`.

Docs:
- [ ] `AGENTS.md`: remove invariant 7, the `src/v2/` transition rule.
- [ ] `docs/SPEC.md`, `docs/RUNBOOK.md`: update paths.

Done when `npm run build` ships no v1 code, and all checks pass on the promoted rules: lint, layers, unit, emulator, E2E.

## C. Cutover day (in this order)

1. **Tell commissioners** v1 is frozen. Nothing entered in v1 after this point is archived.
2. **Archive v1** in Cloud Shell:
   ```bash
   cd Draft-App && git pull && bash scripts/archive-v1.sh
   ```
   It prints the dated folder it wrote. This only reads v1.
3. **Merge the cutover PR.**
4. **GitHub → Actions → Deploy (prod) → Run workflow** on `main`, then **approve** it when GitHub asks. It runs every test, deploys the rules to `draft-prod` first and then the app, and checks the TTL policies.
5. **Make yourself league admin in `draft-prod`.** Same as dev (`RUNBOOK.md` §1.4), but choose database **`draft-prod`**.
6. **Smoke test** on `https://gen-lang-client-0337267823.web.app`:
   - Google sign-in, and an email link.
   - League HQ → **+ New season** → add an AAA commissioner.
7. **Send the new address** to commissioners and coaches.
8. **Retire v1** when you're comfortable, in AI Studio (unpublish). Until then it still works at the old address. To avoid confusion, retire it before teams start entering data in v2.

## D. If something goes wrong

- **The new app misbehaves:** run **Deploy (prod)** on the previous good commit (revert on `main`, then deploy). Rules and app always go out together.
- **Bad data in `draft-prod`:**
  - a pick or a single edit: use Undo, or a commissioner fixes it
  - anything larger: restore from point-in-time recovery (any minute in the last 7 days) or a daily backup into a **new** database, then check it (`RUNBOOK.md`, backups)
- **Need v1 back:** it was never changed. Re-publish it in AI Studio, or keep using its address if not yet retired. The archive in `gs://gen-lang-client-0337267823-v1-archive` holds the cutover-day copy.
