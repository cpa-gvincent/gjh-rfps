# Current status — gjh-rfps

Last updated 2026-12-03, afternoon, America/Chicago. Confirm live dashboard state before treating any apply as done; this file is the workstream's record, not a live query of gjhtest.

## What works in the repo (`main`)

- Parameter-centric registry: mailboxes, sources, partners, generated website monitors, 41 registered PlanetBids portals.
- Shared `core/` pipeline plus `scripts/run-delta.mjs` and `.github/workflows/daily-delta.yml` (cron 12:00 UTC).
- Additive Supabase migrations `0001`–`0004` (schema `rfps` only), validated on PGlite.
- Static site in `site/`: Licenses, Projects, Pipeline (6 months), and **Sources** (reads `rfps.sources` with the anon key + a signed-in allowlisted user). Opportunities show an **Open** link to the solicitation. The Sources view shows name, platform, state, health, last checked (Chicago time), registration needed, Open listing, Register / log in, and the credential *name* only. Sign-in accepts a Supabase invite or magic-link callback (`#access_token=…` or `?token_hash=&type=`) as well as a typed one-time code; the login screen shows the real Auth error text.
- Allowlisted users can already `SELECT` `rfps.sources` (policy `read_sources` in `0001`). No migration `0005` / `apply_07` was needed.

## What is (and is not) applied on gjhtest

Project `ocfumwfeqccdwoawqlmg`. Apply files live in `/workspace/gjh-rfps-arch/` and are pasted into the SQL editor; this repo never pushes schema itself.

| Apply file | What it does | Status |
|---|---|---|
| `apply_01_migrations.sql` | `0001` + `0002` | Required for later steps; treated as applied with 04. |
| `apply_02_seed.sql` | Real seed (not in git, mode 600) | Treated as applied with 04. |
| `apply_03_documents_pipeline.sql` | `0003`: documents, details, `v_pipeline_6mo`, `rfp-docs` bucket | **Not recorded as applied.** Pipeline tab and document capture depend on it. If the storage policy fails, create it in Dashboard → Storage (see `APPLY.md`). |
| `apply_04_sources.sql` | `0004` + website directory upsert | **Reported applied.** |
| `apply_05_sources_sheet2.sql` | Disable 13 non-listing / duplicate-agency rows | **Not recorded as applied.** Without it, those rows can stay enabled after 04. |
| `apply_06_planetbids.sql` | 41 PlanetBids portals | **Reported applied.** Best after 05, but valid on 04 alone. |

Do not apply anything live, do not push, and do not redeploy Pages unless George asks for that specific step.

Expected `rfps.sources` scrape totals, once the listed applies are in place:

- 04 only: scrape_total 170, enabled 114
- 04 + 05: 170 / 103
- 04 + 06: 211 / 155
- 04 + 05 + 06: 211 / 144

## What still blocks “go to the site, register, get the RFPs”

1. **Anon / publishable key** is still the placeholder in the repo `site/config.js`. The already-deployed Pages site (https://gjh-rfps.pages.dev, and the Access-protected custom domain) has a publishable key set at deploy time — do not redeploy the placeholder over it (`scripts/check-site.mjs` rejects service-role-looking keys).
2. **`apply_03`** if it is not yet on gjhtest — otherwise the Pipeline tab, documents drawer and daily-delta document writes will fail.
3. **`apply_05`** if George wants the stricter directory (archives and single-notice pages disabled).
4. **Schema `rfps` exposed** in Supabase Settings → API → Exposed schemas (needed for PostgREST, including the Sources view).
5. **Auth:** email OTP on, public sign-ups off, `george@gjh-inc.com` (and any other named user) in `rfps.app_users`.
6. **Push** is done: work continues on `main` at `cpa-gvincent/gjh-rfps`.
7. **Cloudflare Pages** is a direct upload (not auto-deployed from `main`). The live `site/` is still an older build (no Sources/Pipeline tabs, no invite-link sign-in). A manual redeploy of current `site/` is needed, with the existing publishable key kept in `config.js`. Access policy already limits rfps.gjh-inc.com to george@ — consult@ and jasmine@ also need to be allowed in Access, or they will be stopped before the site sign-in.
8. **GitHub Actions secrets** for daily-delta (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, Gmail OAuth, `SAM_API_KEY`) — listed in `docs/OPERATIONS.md`.
9. **consult@ mailbox / BidPrime forwarding** and the n8n credential **Supabase rfps (service)** (service key only, never in the site). n8n workflows stay inactive until George turns them on. Daily-delta in Actions is the primary scheduler.

Vendors: people signed in can follow Register / log in and use the named GJH identity. They still have to complete each portal's own registration. Logging in from the pipeline (to download addenda, etc.) is not enabled until `terms.automation` is reviewed.

## Next steps (human-approved, one at a time)

1. Confirm in the gjhtest SQL editor whether `0003` / `apply_03` and `apply_05` have been pasted; apply whichever are missing, in order, if George wants them.
2. Put the anon key in the deploy of `site/config.js`, run `npm test`, redeploy Pages, and sign in at https://rfps.gjh-inc.com to check Licenses and Sources.
3. Grant GitHub access, add the remote, push `feat/architecture-phase1`, open the PR (do not merge until George says so).
4. Install Actions secrets; run `daily-delta` once as a dry run, then live.
5. Wire consult@ / BidPrime and the n8n service credential; activate OPB workflows only when George asks.
