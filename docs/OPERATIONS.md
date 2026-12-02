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
5. Zero Trust → Access → self-hosted application `rfps.gjh-inc.com`, policy: emails `george@gjh-inc.com` (+ named users).
6. Verify: anonymous request → Access login; signed-in non-allowlisted email → empty lists; George → both tracks.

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
- Access self-hosted application "GJH RFPs" on `rfps.gjh-inc.com`; policy "George only" (allow email george@gjh-inc.com), one-time PIN login.
- The `*.pages.dev` hostname is NOT behind Access; it only serves the static shell (no data; data is behind Supabase RLS).
- Site shows "Not configured yet" until `site/config.js` has the Supabase anon key; then `npm test && npm run deploy:pages`.
