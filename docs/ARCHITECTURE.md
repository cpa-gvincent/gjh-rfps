# gjh-rfps — Architecture (v0.2)

Status: phase 1 code in branch `feat/architecture-phase1`. **No migration applied, no Cloudflare change, no n8n change.**
Target: `https://rfps.gjh-inc.com`. Supabase project **gjhtest** (ref `ocfumwfeqccdwoawqlmg`, region ap-south-1). Times: America/Chicago.

## 0. Reference repos
| Repo | Access on 2026-12-01 | Use |
|---|---|---|
| `cpa-gvincent/gjh-rfps` | Not visible to either GitHub connector (404). The Cursor GitHub App is granted only `Agentic-LanggraphCrash-course`. | Target repo. This branch is prepared locally and is pushed once access is granted. |
| `GJH-INC/GJH_platform` | Not visible (404). The org listing shows `website`, `gjh-consulting-network`, `incwebsite` and `Demo`. | **Alignment pending.** See §12. |
| `GJH-INC/gjh-consulting-network` | Readable. | Stand-in house style, mirrored below. |

House style mirrored from `gjh-consulting-network`:
- Node >= 22 and ESM, with no framework or bundler. The site is a static `site/` folder; tests are plain `node:test` and `scripts/*.mjs` checks.
- Cloudflare Pages deployed via `wrangler pages deploy site --project-name …`, with `wrangler` pinned exactly.
- Ordered SQL migrations `NNNN_name.sql`.
- Docs set: `AGENTS.md` plus `docs/{ARCHITECTURE,OPERATIONS,SECURITY,ROLLBACK}.md`. `.dev.vars.example` holds placeholders only.
- CI on PR and push to main with `contents: read`, concurrency, `npm ci`, `npm test`.
- Agents prepare; humans approve deploy, DNS, credentials and activation.

## 1. Goals and scope
1. Supabase becomes the system of record. The Google Sheet becomes an **optional mirror, off by default**.
2. The v2 pipeline is kept as-is: registry (`sources/` 39 incl. BidPrime, `partners/` 6, `config/tracks`), shared `core/`, and n8n as the engine. Only the store changes: `OPB_STORE=supabase`.
3. Licenses (Zoom first-class) and Projects (OpenAI, Anthropic, Omnissa, Databricks, Snowflake) stay separate tracks.
4. BidPrime (account `consult@gjh-inc.com`) is ingested through saved-search email alerts first.
5. Read-only gated site on Cloudflare Pages. Status edits are deferred to phase 5.

## 2. System diagram
```mermaid
flowchart LR
  subgraph Sources["Registry: sources/*.json, partners/*.json"]
    GM[Gmail george@gjh-inc.com]
    CM[Gmail consult@gjh-inc.com<br/>BidPrime alerts - not connected yet]
    SAM[SAM.gov API 1-2 calls/day]
    PO[Portal alerts]
    PA[Partner threads: Zoom, OpenAI, Anthropic, Omnissa, Databricks, Snowflake]
  end
  GM & CM & SAM & PO & PA --> N8N
  subgraph N8N["n8n automation.gjh-inc.com - OPB workflows"]
    CORE[core/*.js route-parse-normalize-filter-score-merge] --> ST[SupabaseStore -> rpc/ingest_batch]
  end
  ST -->|service key, Content-Profile: rfps| DB[(Supabase gjhtest<br/>schema rfps)]
  DB -. opt-in rfps.sync_public_rfp .-> RFP[(public.RFP existing table)]
  DB --> CU[n8n ClickUp Sync]
  DB --> DG[n8n Digest + due-date alerts]
  DB -. optional, off .-> GS[Google Sheet mirror]
  U[George + allowlisted users] -->|Cloudflare Access| CF[Cloudflare Pages rfps.gjh-inc.com]
  CF -->|anon key + user JWT, Accept-Profile: rfps, RLS| DB
```

## 3. Supabase in an existing project (additive only)
gjhtest already contains `public.RFP`, `customers`, `prices`, `products`, `profiles`, `subscriptions`, `users` and the function `handle_new_user`. All have RLS on, no visible policies, and an estimated 0 rows.
- **Everything new lives in schema `rfps`.** Migrations never drop, alter or write those tables. The one exception is the opt-in `rfps.sync_public_rfp()` below, which only inserts or updates `public."RFP"` rows whose `bid_no` matches an rfps row. A CI test (`tests/sql.test.mjs`) enforces this by rejecting `drop`, `truncate`, `alter table public…`, deletes from public, and schema-wide grants on `public`.
- **PostgREST:** add `rfps` to *Settings → API → Exposed schemas*. Clients send `Accept-Profile: rfps` and `Content-Profile: rfps`.
- `public."RFP"` columns: id identity PK, title, description, link, type, `"from"`, duedate date, industry, bid_no. Compatibility is handled in `0002_rfp_compat.sql`:
  - `rfps.v_rfp_compat` exposes exactly the RFP column shape from rfps data:

    | RFP column | Source |
    |---|---|
    | bid_no | unique_id |
    | title | title |
    | link | link |
    | duedate | due_date |
    | `"from"` | source |
    | type | `license` or `project:<type>` |
    | industry | NAICS / partner |
    | description | agency or customer, plus notes |

  - `rfps.sync_public_rfp()` (service role only) upserts by `bid_no` into `public."RFP"` so existing RFP clients keep working. It never deletes and never touches other rows. The trigger that would run it after each ingest is **commented out** until George approves.
  - One-time import from `public.RFP`: not needed today (0 rows). If rows appear before go-live, import them as `unique_id = 'RFP-' || id` with status `New` (planned 0003).

**Schema `rfps`** (`supabase/migrations/0001_init.sql`):
- Enums. Labels are identical to `config/tracks`:
  - `license_status`: New, Reviewed, Curated, Pursuing, Submitted, Won, Lost, NoBid, Closed
  - `project_status`: Signal, Reviewed, Curated, Pursuing, Won, Lost, Closed
  - `track_kind`, `source_type`, `run_status`, `app_role`
- Tables:
  - `partners` and `sources`: registry mirrors, synced by `rfps.sync_registry`. The JSON files stay the source of truth.
  - `opportunities_license` (PK `unique_id`) and `projects` (PK `unique_id`). Both carry `status_locked`, `raw jsonb` and timestamps.
  - `partner_signals`, `change_log` (append-only), `scores`, `runs`.
  - `app_users` allowlist, seeded with `george@gjh-inc.com` as admin.
  - `partner_id` and `source_id` are soft references, so ingest never fails on registry drift.
- Views (`security_invoker`): `v_licenses_open`, `v_projects_open`, `v_due_soon` (14 days), `v_curated_unsynced` (ClickUp queue), `v_rfp_compat`.
- **RLS:** enabled on every table. Access by role:

  | Role | Access |
  |---|---|
  | `anon` | None (no schema usage). |
  | `authenticated` | `SELECT` only, and only when `rfps.is_app_user()` finds the JWT email active in `app_users`. No insert, update or delete. |
  | `service_role` | Writes, through the functions below. |
- Functions (service role only):
  - `rfps.ingest_batch(run_id, track, rows, changes, scores)`: one transaction, upsert on `unique_id`, idempotent. It writes `change_log`, `scores` and `runs`. Human-owned fields win: status when `status_locked`, and `clickup_task_id` / `drive_link` once set.
  - `rfps.sync_registry(partners, sources)`.
  - `rfps.purge_raw(90)`: 90-day retention for raw email-derived payloads.

## 4. n8n -> Supabase write path
- `lib/sinks/supabase_store.mjs` implements `OpportunityStore` (`load`, `saveAll`, `appendChanges`, `describe`). `COLUMN_MAP` maps sheet columns to rfps columns. It writes only via `rpc/ingest_batch`, in batches of 500, and pages reads with `Range`.
- n8n (phase 2, not in this PR) will use HTTP Request nodes against the same RPC. The credential is "Supabase rfps (service)", a Header Auth holding `apikey` and `Authorization`. **The service/secret key exists only in n8n credentials and GitHub secrets.**
- Rollout: first a dry run, then dual-write (Sheet + Supabase), compare counts, and finally switch the Sheet mirror off. Workflows stay inactive until George activates them.

## 5. BidPrime (account consult@gjh-inc.com)
| Route | Status |
|---|---|
| **Saved-search / keyword email alerts** (all plans) | **Phase 4a, implemented:** `sources/bidprime.json` plus `PARSERS.bidprime_alert`. |
| Integrations Module (API, webhooks, MCP, Zapier; paid add-on, by application) | Phase 4b, webhook -> n8n, if George applies. |
| CSV export add-on | Backfill only. |
| Scraping the logged-in UI | Rejected: their terms exclude bulk extraction, and it is fragile. |

- **Senders:** `alerts@`, `noreply@`, `no-reply@`, `notifications@` and `trial@bidprime.com`, plus `@bidprime.com`. Matching is gated by the alert `subject_re`; rep and sales mail ("Overview", promos, invites) is excluded.
- **Mailbox:** alerts land in **consult@gjh-inc.com, which is not connected**. The source works unchanged once either of these is done:
  - (a) consult@ is added as a second Gmail credential in n8n (listed in `mailboxes`), or
  - (b) consult@ auto-forwards BidPrime mail to george@. Forwarded copies come `From: consult@gjh-inc.com`; that exact-address match beats the generic `@gjh-inc.com` internal source.
- **Parser** (provisional until a real paid alert is captured):
  1. Labelled lead blocks, one row each, with `UniqueID = BP-<bid id>` and `Sol#` in Notes, so a lead also seen on SAM.gov or a portal merges instead of duplicating.
  2. Else BidPrime lead links.
  3. Else a `BP-EML-<msgId>` review pointer, so nothing is silently dropped.
- George signs in to BidPrime himself. No BidPrime password is stored anywhere.

## 6. Cloudflare app
- Static `site/` on **Cloudflare Pages** (project `gjh-rfps`), vanilla JS, no Worker. `rfps.gjh-inc.com` carries no mail records, so a Pages custom domain (proxied CNAME) is enough.
- Headers and CSP live in `site/_headers`. `connect-src` allows only `https://ocfumwfeqccdwoawqlmg.supabase.co`.
- **Gate:** Cloudflare Access (Zero Trust, email OTP, allow george@ plus named users) in front of the hostname, **and** Supabase Auth email OTP (`create_user: false`) with the `app_users` allowlist. RLS is the real data boundary.
- **Views (phase 1):** Licenses and Projects tables with search, open-only and partner filters, a due-in-14-days highlight, and title links to the source. All values are rendered as text only.

## 7. Repo layout
```
AGENTS.md README.md package.json .gitignore .dev.vars.example .github/workflows/ci.yml
docs/      ARCHITECTURE OPERATIONS SECURITY ROLLBACK BIDPRIME PIPELINE (v2 pipeline internals)
config/ sources/ partners/      registry (parameters)
core/                           n8n-portable logic (unchanged from v2 + bidprime_alert)
lib/       core.mjs registry.mjs sinks/{index,supabase_store,clickup_plan,digest}.mjs
n8n/       build.py deploy.py glue/            (workflows/ and backups/ are generated, gitignored)
supabase/  migrations/0001_init.sql 0002_rfp_compat.sql
site/      index.html app.js config.js styles.css _headers
cloudflare/wrangler.toml
scripts/   run-local seed-supabase check-site scan-secrets export_xlsx ingest_mcp_messages
tests/     synthetic fixtures only (+ PGlite SQL tests with a Supabase shim)
```

## 8. Environment and secrets
| Name | Where |
|---|---|
| `SUPABASE_URL` | Public, in `site/config.js`. |
| `SUPABASE_ANON_KEY` (publishable) | Public by design; set in `site/config.js` at deploy. |
| `SUPABASE_SERVICE_KEY` | **n8n credential, GitHub secret, local untracked env only.** |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | GitHub secrets, for `supabase db push`. |
| `OPB_STORE` | `json` (default) or `supabase`. |
| `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` | Env only. The token needs Pages Edit; DNS Edit only for the one-time custom domain. |
| n8n API key | `secrets/n8n_api_key`, gitignored. |
| SAM key, Gmail, ClickUp | n8n credentials. |

## 9. CI / CD
- **CI:** `npm ci`, then `npm test` (site checks, secret scan, 57 unit, n8n and SQL tests on PGlite), then `python3 n8n/build.py`.
- **CD** (manual, human-approved), in order:
  1. `supabase db push`
  2. `npm run db:seed`
  3. `npm run deploy:n8n` (stays inactive)
  4. `npm run deploy:pages`
  5. Verify.

## 10. Phases
| Phase | Deliverable | Exit |
|---|---|---|
| 1 (this PR) | Repo, registry and pipeline port, `rfps` schema + RLS + ingest RPC + RFP compat, Supabase store, seed script, site skeleton, CI | `npm test` green |
| 2 | Apply migrations to gjhtest, expose `rfps`, seed 37 licenses and 9 projects, n8n HTTP nodes -> `ingest_batch` (inactive), dry run | Counts match; re-run produces no diff |
| 3 | Pages deploy + Access + Supabase OTP on `rfps.gjh-inc.com` | George signs in; anon is blocked |
| 4a/4b | BidPrime alerts live (consult@ connected or forwarded), then webhook if approved | `BP-` rows dedupe against SAM |
| 5 | Status and notes edits (`set_status` RPC sets `status_locked`), ClickUp and digest from DB, optional Sheet mirror, enable RFP sync trigger if wanted | Edits logged in `change_log` |
| 6 | Monitoring, backups, retention schedule (`purge_raw`), rollback drill | Runbooks done |

## 11. Decisions (taken with recommendations; George may override)
1. gjh-rfps holds the whole pipeline.
2. Gate is Cloudflare Access plus Supabase Auth.
3. The Google Sheet is an optional mirror, off by default.
4. Status edits are phase 5.
5. Raw payload retention is 90 days.
6. Supabase uses the existing project gjhtest, schema `rfps`, additive only.
7. BidPrime starts with email alerts.

Still open:
- RFP sync trigger: on or off?
- Who besides George goes on the allowlist?
- Apply for the BidPrime Integrations Module?
- Zoom Partner API credentials?

## 12. GJH_platform alignment (pending access)
Nothing here assumes GJH_platform internals. Once it is readable, check:
- Framework: if it uses Next, Vite or Astro, move `site/` onto it; the data layer is plain `fetch` and portable.
- Supabase conventions: schema naming, migration filename style (`NNNN_` vs timestamp), auth and `profiles` usage. gjhtest's `profiles`, `users` and `handle_new_user` suggest a Supabase starter, so we could reuse `public.profiles` for roles instead of `rfps.app_users`.
- Cloudflare setup (Pages vs Workers, env naming) and CI actions versions.
Any differences will be listed in a follow-up PR.
