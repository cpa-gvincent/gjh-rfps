# Operations runbook

## Ownership
| Area | Owner |
|---|---|
| Registry (sources, partners, scoring) | George |
| Supabase gjhtest / schema `rfps` | George (infrastructure) |
| Cloudflare Pages, Access, DNS for rfps.gjh-inc.com | George (infrastructure) |
| n8n workflows and credentials | George |
| BidPrime account (consult@gjh-inc.com) | George |

Agents prepare and validate; George approves every live operation (see `AGENTS.md`).

## Phase 2 — first database load (human-approved)
1. Supabase dashboard (gjhtest): *Settings → API → Exposed schemas* → add `rfps`.
2. Apply migrations: `export SUPABASE_ACCESS_TOKEN=…` (env only) then `supabase link --project-ref ocfumwfeqccdwoawqlmg && supabase db push`.
   Verify: `select count(*) from rfps.app_users;` = 1 and `public."RFP"` unchanged.
3. Seed: `npm run db:seed:dry -- --from <path to data/store>` then, with `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` exported (never as arguments), `npm run db:seed -- --from <path>`.
4. n8n: create credential **Supabase rfps (service)** (Header Auth: `apikey` and `Authorization: Bearer <service key>`) in the n8n UI; the agent then rebuilds workflows with HTTP nodes calling `rpc/ingest_batch` — still inactive.
5. Optional: run `select rfps.sync_public_rfp();` if existing `public.RFP` clients should see pipeline rows.

## Phase 3 — site
1. Supabase Auth: enable Email OTP; make the email template include `{{ .Token }}`; disable public sign-ups (the site uses `create_user: false`).
2. Put the anon/publishable key in `site/config.js` (public by design) and run `npm test`.
3. Cloudflare: create Pages project `gjh-rfps`; scoped token (Pages Edit) via env; `npm run deploy:pages`.
4. Attach custom domain `rfps.gjh-inc.com` in Pages (creates the proxied CNAME). Do not touch MX/SPF/TXT records of `gjh-inc.com`.
5. Zero Trust → Access → self-hosted application `rfps.gjh-inc.com`, policy: emails `george@gjh-inc.com`, `consult@gjh-inc.com`, `jasmine@gjh-inc.com` (one-time PIN). Copy the application's AUD tag; do not commit it.
6. Pages secrets (production only, never in git): `CF_ACCESS_TEAM_DOMAIN=gjh-inc.cloudflareaccess.com`, `CF_ACCESS_AUD` (the AUD tag), `VIEWER_EMAILS=george@gjh-inc.com,consult@gjh-inc.com,jasmine@gjh-inc.com`, `SUPABASE_URL`, `SUPABASE_SCHEMA=rfps`, `SUPABASE_SERVICE_ROLE_KEY`. The service key is the same class of secret as the GitHub Actions service key. Placeholders live in `.dev.vars.example` only.
7. `npm run deploy:pages` from the repo root uploads `site/` and the Pages Functions in `functions/` (`functions/api/[[path]].js` → `lib/viewer-api.mjs`). Do not redeploy, and do not set those secrets, unless George asks for that step.
8. Verify: anonymous request → Access email PIN; an Access user on `VIEWER_EMAILS` sees Licenses, Projects, Pipeline, and Sources with no second sign-in; an Access user who is not on `VIEWER_EMAILS` gets 403; george@ can open Admin sign-in and complete Supabase OTP. `*.pages.dev` is not behind Access and must not receive the service key.

## n8n workflows (https://automation.gjh-inc.com) — all deployed INACTIVE
| Workflow | ID | Schedule (America/Chicago) |
|---|---|---|
| OPB - Email Intake (Licenses and Zoom DRs) | Rxx2LBwbhcEuUx45 | every 15 min |
| OPB - Portal Email Intake (incl. BidPrime) | mJ9rwJvv4YxDXe4z | every 30 min |
| OPB - Partner Projects Intake | BpGC5isDVlBa9z1T | hourly |
| OPB - SAM.gov Monitor | ODWXcnKoVws1ltrC | 06:00 daily, 1 API call |
| OPB - Change Detection | LWyLsrViJKHtLeTH | 06:30 daily, ≤2 SAM calls |
| OPB - ClickUp Sync | intZQY2JbiABPsYr | hourly |
| OPB - Daily Digest | pUXDg4pW50TxP4Le | 07:00 daily |

Before activating: attach Gmail (george@ and, for BidPrime, consult@), ClickUp, SAM.gov (HTTP Query Auth `api_key`) and Supabase credentials in the n8n UI. SAM.gov personal key without a role = 10 calls/day (budget: monitor 1, change detection 2, reserve 7). Activate in order: Email Intake → Portal Intake → Partner Projects → SAM → Change Detection → ClickUp Sync → Digest, watching first executions. ClickUp "Partner Projects" list (1700460000002306) needs statuses/custom fields added in the UI (API cannot create them).

`npm run deploy:n8n:dry` backs up to `n8n/backups/<ts>/` and prints the plan; `npm run deploy:n8n` PUTs in place and verifies non-OPB workflows/credentials are unchanged and all OPB workflows inactive.

## Local runs
- `npm run run:local` — JSON store in `data/store` (gitignored) + raw messages in `data/inbox/messages` → updated store, `data/out/{run_report.json,digest.html,clickup_plan.json}`.
- Optional private first-run seed: `data/seed/license.json` (gitignored).
- `OPB_STORE=supabase npm run run:local` runs the same pipeline against Supabase (env credentials).

## Retention
`select rfps.purge_raw(90);` daily (n8n Digest workflow or pg_cron) — drops raw email-derived payloads older than 90 days.

## Troubleshooting
- Row missing: `run_report.json` → `dropped` (filter reason) / `unrouted`; adjust `sources/<id>.json` → `match`.
- Wrong track/type: `PROJECT_RULES` and `reclassify` in `core/`.
- Duplicates: add a stable `PartnerRef` or `Sol#` so alias keys match.
- BidPrime pointer rows (`BP-EML-…`): the alert format changed — capture a sample (sanitised) and update `PARSERS.bidprime_alert`.

## Cloudflare state (set up 2026-12-01, America/Chicago)
- Pages project `gjh-rfps` (direct upload, production branch `main`), first deployment of `site/` from local branch `feat/architecture-phase1`. URL: https://gjh-rfps.pages.dev
- Custom domain `rfps.gjh-inc.com` attached; proxied CNAME `rfps -> gjh-rfps.pages.dev` in zone gjh-inc.com. No other DNS records changed.
- Access self-hosted application "GJH RFPs" on `rfps.gjh-inc.com`; one-time PIN login. Viewers who pass Access and are on `VIEWER_EMAILS` read lists through `/api/*` and do not get a second Supabase OTP. Admin/dev (george@) uses the collapsed Admin sign-in (Supabase OTP / magic link).
- The `*.pages.dev` hostname is NOT behind Access. Do not give it the service key. The viewer API refuses to run without `SUPABASE_SERVICE_ROLE_KEY`, and that key belongs only on the production Pages environment.
- `site/config.js` in git stays the anon-key placeholder. The service role key is never written into the repo. Setting Pages secrets and redeploying are separate, human-approved steps.

## Daily delta (GitHub Actions)

Workflow: `.github/workflows/daily-delta.yml`. It runs daily at 12:00 UTC (06:00 CST, 07:00 CDT) and on manual dispatch. A manual run is a dry run unless you untick the box.

- **Local dry run:** `node scripts/run-delta.mjs --local --dry-run --messages <dir-of-message-json>`. It needs no secrets.
- **Live run:** needs `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Migration `0003` must be applied first, and `rfps` must be in the exposed schemas.
- **Job summary:** shows counts (new / changed / closed / reopened / unchanged), each source's status and skip reason, document counts, and the first 50 delta rows. The summary is visible to anyone with read access to the repo, so keep the repo private.
- **Concurrency:** group `gjh-rfps-daily-delta`, and runs never overlap. SAM.gov is limited to 1 call per day from Actions.

### GitHub Actions secrets

Add these under **Settings → Secrets and variables → Actions**, or in the `production` environment. Never commit them or paste them into issues.

| Secret | Required | Used for |
|---|---|---|
| `SUPABASE_URL` | yes | `https://ocfumwfeqccdwoawqlmg.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | yes | Service role / secret key: writes via `rpc/ingest_batch` and `register_document`, and Storage uploads. Never the anon key. |
| `GMAIL_CLIENT_ID` | for mail | One Google OAuth client (Desktop or Web) with scope `https://www.googleapis.com/auth/gmail.readonly`. |
| `GMAIL_CLIENT_SECRET` | for mail | Client secret of that OAuth client. |
| `GMAIL_REFRESH_TOKEN_GEORGE` | for george@ | Refresh token for george@gjh-inc.com (read-only scope). |
| `GMAIL_REFRESH_TOKEN_CONSULT` | for consult@ (BidPrime) | Refresh token for consult@gjh-inc.com. |
| `GMAIL_REFRESH_TOKEN_PROJ` | for proj@ | Refresh token for proj@gjh-inc.com. |
| `GMAIL_REFRESH_TOKEN_REQSGJH` | for reqsgjh@ | Refresh token for reqsgjh@gmail.com (the OAuth app must allow external/test users). |
| `SAM_API_KEY` | for SAM.gov | Personal SAM.gov API key (10/day). |

How a mailbox maps to its secrets:
- `config/mailboxes/<id>.json → actions.{client_id_env, client_secret_env, refresh_token_env}`.
- **New mailbox:** add the JSON file, add a `GMAIL_REFRESH_TOKEN_<ID>` secret, and add one `env:` line in `daily-delta.yml`.

How a source with a login maps to its secret:
- `auth.credential_ref = "gh:<SECRET_NAME>"` means the runner reads `process.env.<SECRET_NAME>`. Add the matching `env:` line in the workflow.
- `n8n:<name>` refs are only usable inside n8n.
- `vault:<name>` refs are only usable by a human-mediated or browser runner.

Missing secrets never fail the job: that target is skipped and the summary says which secret is missing.

Google Workspace alternative (gjh-inc.com mailboxes only): a service account with domain-wide delegation (`gmail.readonly`) would replace the three gjh-inc.com refresh tokens. It is not implemented yet; refresh tokens are simpler to start with.

### Site monitor in the daily delta
The daily delta also re-checks every enabled site in `sources/sites/` (about 115 polite GETs, ~3 minutes). It needs only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (no per-site secrets).
- **Skip it:** `--no-sites`.
- **Limit it:** `--site-limit N`.
- **Dry run:** a dry run still performs the GETs but writes nothing.
- **Refresh the directory:** `node scripts/import-site-sheets.mjs` after updating the CSV/TSV sheets in `/workspace/gjh-rfps-arch/site_sheets/`. Then run `npm test`, review `git diff sources/sites`, and apply the regenerated `apply_04_sources.sql`.
- **Portal logins:** one credential name per platform under the single GJH vendor identity (`vault:gjh-portals` default, `vault:planetbids-reqsgjh` for PlanetBids); see `docs/RUNNERS.md`. Nothing for this goes into GitHub secrets yet.

- **Refresh the registered PlanetBids portals:** edit `/workspace/gjh-rfps-arch/site_sheets/planetbids_registered.tsv` (name, portal_id, url, registered, has_bid_pin; never passwords/PINs), run `node scripts/import-planetbids.mjs`, `npm test`, then apply the regenerated `apply_06_planetbids.sql`.
