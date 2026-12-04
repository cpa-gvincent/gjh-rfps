# Current status — gjh-rfps

Last updated 2026-12-03, America/Chicago. Confirm live dashboard state before treating any apply as done; this file is the workstream's record, not a live query of gjhtest.

## What works in the repo (`main`)

- Parameter-centric registry: mailboxes, sources, partners, generated website monitors, 41 registered PlanetBids portals.
- Shared `core/` pipeline plus `scripts/run-delta.mjs` and `.github/workflows/daily-delta.yml` (cron 12:00 UTC).
- Additive Supabase migrations `0001`–`0005` (schema `rfps` only), validated on PGlite.
- `0005_viewer_view_grants.sql` grants `service_role` `SELECT` on `v_licenses_open`, `v_projects_open` and `v_pipeline_6mo` for the Pages Function. It does not change RLS. There is no `apply_07`; earlier notes that said “no migration 0005 was needed” were incorrect.
- Phase 1 opportunity-workspace specification in `docs/PHASE1_SPEC.md`, including the stale-replacement review route.
- Static site in `site/`: Licenses, Projects, Pipeline (6 months), and **Sources**. Approved viewers complete the Cloudflare Access email PIN and then the site calls `/api/me` and the list endpoints (`functions/api/[[path]].js`, `lib/viewer-api.mjs`) with no second sign-in. The allowlist is the Pages secret `VIEWER_EMAILS`, not a query of `rfps.app_users`. Admin/dev (george@) still has the collapsed Admin sign-in: Supabase OTP, invite, or magic link (`#access_token=…` or `?token_hash=&type=`). `/api/me` reports `role: 'viewer'` even for george@. Opportunities show an **Open** link. The Sources view shows name, platform, state, health, last checked (Chicago time), registration needed, Open listing, Register / log in, and the credential *name* only.
- Allowlisted users can already `SELECT` `rfps.sources` (policy `read_sources` in `0001`).

## What is (and is not) applied on gjhtest

Project `ocfumwfeqccdwoawqlmg`. Apply files live in `/workspace/gjh-rfps-arch/` and are pasted into the SQL editor; this repo never pushes schema itself.

Live gjhtest migration state is **unverified** from this checkout: no Supabase credentials or CLI auth were available, and no live query was run. Do not treat any status below as confirmed until it is read back from gjhtest. The reported 37 licenses and 10 projects are also unverified; older repo notes mention 9 projects.

| Apply file | What it does | Status |
|---|---|---|
| `apply_01_migrations.sql` | `0001` + `0002` | Required for later steps; reported applied, unverified. |
| `apply_02_seed.sql` | Real seed (not in git, mode 600) | Reported applied, unverified. |
| `apply_03_documents_pipeline.sql` | `0003`: documents, details, `v_pipeline_6mo`, `rfp-docs` bucket | **Recorded as not applied; unverified.** Pipeline tab and document capture depend on it. If the storage policy fails, create it in Dashboard → Storage (see `APPLY.md`). |
| `apply_04_sources.sql` | `0004` + website directory upsert | **Reported applied; unverified.** |
| `apply_05_sources_sheet2.sql` | Disable 13 non-listing / duplicate-agency rows | **Recorded as not applied; unverified.** Without it, those rows can stay enabled after 04. |
| `apply_06_planetbids.sql` | 41 PlanetBids portals | **Reported applied; unverified.** Best after 05, but valid on 04 alone. |

Do not apply anything live, do not push, and do not redeploy Pages unless George asks for that specific step.

Expected `rfps.sources` scrape totals below are calculated from the registry, not read from gjhtest:

- 04 only: scrape_total 170, enabled 114
- 04 + 05: 170 / 103
- 04 + 06: 211 / 155
- 04 + 05 + 06: 211 / 144

## What still blocks “go to the site, register, get the RFPs”

1. **Anon / publishable key** is still the placeholder in the repo `site/config.js`. The already-deployed Pages site (https://gjh-rfps.pages.dev, and the Access-protected custom domain) has a publishable key set at deploy time — do not redeploy the placeholder over it (`scripts/check-site.mjs` rejects service-role-looking keys).
2. **`apply_03`** if it is not yet on gjhtest — otherwise the Pipeline tab, documents drawer and daily-delta document writes will fail.
3. **`apply_05`** if George wants the stricter directory (archives and single-notice pages disabled).
4. **Schema `rfps` exposed** in Supabase Settings → API → Exposed schemas (needed for PostgREST, including the Sources view).
5. **Auth:** viewers need Cloudflare Access (email PIN) plus a `VIEWER_EMAILS` entry. Admin/dev (george@) still needs Supabase email OTP, public sign-ups off, and an `rfps.app_users` row. The viewer API's `SUPABASE_SERVICE_ROLE_KEY` is a production Pages secret only — it is not in the repo, and this change does not set it.
6. **Push/remote:** `origin` is configured at `cpa-gvincent/gjh-rfps`; `main` tracks `origin/main`. Phase 1 changes go through stacked PRs and are not merged without approval.
7. **Cloudflare Pages** is a direct upload (not auto-deployed from `main`). The live site may not yet serve this viewer API; live state is unverified. A later manual redeploy must keep the existing publishable key in `config.js` (the git copy stays the placeholder) and must not be done unless George asks. Before that redeploy, Pages needs the production secrets `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `VIEWER_EMAILS`, `SUPABASE_URL`, `SUPABASE_SCHEMA`, and `SUPABASE_SERVICE_ROLE_KEY`. Access must allow george@, consult@, and jasmine@, or they are stopped before `/api/*`. Do not put the service key on `*.pages.dev`.
8. **GitHub Actions secrets** for daily-delta (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, Gmail OAuth, `SAM_API_KEY`) — listed in `docs/OPERATIONS.md`.
9. **BidPrime / n8n:** the consult@ Gmail connection is reported working; 19 alerts and 111 matched bids were reviewed, and 8 leads are staged but not loaded. The n8n credential **Supabase rfps (service)** remains outstanding. n8n workflows stay inactive until George turns them on. Daily-delta in Actions is the primary scheduler.

Vendors: people signed in can follow Register / log in and use the named GJH identity. They still have to complete each portal's own registration. Logging in from the pipeline (to download addenda, etc.) is not enabled until `terms.automation` is reviewed.

## Next steps (human-approved, one at a time)

1. Review PR 0 (Phase 1 specification and these reconciliations) and PR 1 (`0006` plus PGlite tests). Stop after PR 1 for George's review; do not merge without approval.
2. With read-only gjhtest access, confirm whether `0003` / `apply_03` and `apply_05` have been pasted, and read back the actual license/project counts. Apply whichever are missing, in order, only if George asks.
3. Put the anon key in the deploy of `site/config.js`, run `npm test`, redeploy Pages, and sign in at https://rfps.gjh-inc.com to check Licenses and Sources.
4. Install Actions secrets; run `daily-delta` once as a dry run, then live.
5. Load the 8 staged BidPrime leads only with separate approval; wire the n8n service credential and activate OPB workflows only when George asks.
