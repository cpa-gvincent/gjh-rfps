# gjh-rfps — Architecture (v0.3)

Status: repo is pushed on `main` at `cpa-gvincent/gjh-rfps`. Migrations `0001`–`0005` are in the repo and validated on PGlite; **live gjhtest apply state is unverified**. Phase 1 workspace design is in `docs/PHASE1_SPEC.md`; no `0006`+ migration has been applied live. No Cloudflare or n8n change is made by this document.
Target: `https://rfps.gjh-inc.com`. Supabase project **gjhtest** (ref `ocfumwfeqccdwoawqlmg`, region ap-south-1). Times: America/Chicago.

## 0. Reference repos
| Repo | Access on 2026-12-03 | Use |
|---|---|---|
| `cpa-gvincent/gjh-rfps` | Local checkout and `origin`; `main` tracks `origin/main` at `7b4b13f`. | Target repo. Phase 1 work goes through PRs. |
| `GJH-INC/GJH_platform` | Reviewed. Next.js/Supabase/Stripe starter. | Auth/UI reference only; not an RFP domain model. See §12. |
| `GJH-INC/gjh-consulting-network` | Previously readable. | Stand-in house style, mirrored below. |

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
    CM[Gmail consult@gjh-inc.com<br/>BidPrime alerts - connected]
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
  CF -->|Access JWT + VIEWER_EMAILS, fixed SELECTs via Pages Function| DB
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
  - One-time import from `public.RFP`: not needed today (0 rows). If rows appear before go-live, import them as `unique_id = 'RFP-' || id` with status `New`.

**Schema `rfps`** (`supabase/migrations/0001_init.sql`, extended by `0003`–`0005`):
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
- `0003_documents_pipeline.sql` adds `documents`, `opportunity_details`, `source_cursors`, `source_runs`, `opportunity_hashes`, `v_pipeline_6mo` and the guarded private `rfp-docs` bucket. It does not rewrite legacy documents.
- `0004_source_sites.sql` adds website health/URL/fingerprint columns, `upsert_sites`, `record_source_health` and `v_source_health`.
- `0005_viewer_view_grants.sql` grants `service_role` `SELECT` on `v_licenses_open`, `v_projects_open` and `v_pipeline_6mo`. It does not change RLS; there is no `apply_07`.

## 4. n8n -> Supabase write path
- `lib/sinks/supabase_store.mjs` implements `OpportunityStore` (`load`, `saveAll`, `appendChanges`, `describe`). `COLUMN_MAP` maps sheet columns to rfps columns. It writes only via `rpc/ingest_batch`, in batches of 500, and pages reads with `Range`.
- n8n (later, and inactive until George activates it) will use HTTP Request nodes against the same RPC. The credential is "Supabase rfps (service)", a Header Auth holding `apikey` and `Authorization`. **The service/secret key exists only in n8n credentials and GitHub secrets.**
- Rollout: first a dry run, then dual-write (Sheet + Supabase), compare counts, and finally switch the Sheet mirror off. Workflows stay inactive until George activates them.

## 5. BidPrime (account consult@gjh-inc.com)
| Route | Status |
|---|---|
| **Saved-search / keyword email alerts** (all plans) | **Parser implemented; trial mailbox connected:** `sources/bidprime.json` plus `PARSERS.bidprime_alert`. Live loading needs separate approval. |
| Integrations Module (API, webhooks, MCP, Zapier; paid add-on, by application) | Phase 4b, webhook -> n8n, if George applies. |
| CSV export add-on | Backfill only. |
| Scraping the logged-in UI | Rejected: their terms exclude bulk extraction, and it is fragile. |

- **Senders:** `alerts@`, `noreply@`, `no-reply@`, `notifications@` and `trial@bidprime.com`, plus `@bidprime.com`. Matching is gated by the alert `subject_re`; rep and sales mail ("Overview", promos, invites) is excluded.
- **Mailbox:** alerts land in **consult@gjh-inc.com**, which is connected for this workstream. A Gmail connection was used to review the Free Trial alerts; the n8n credential and live scheduler remain separate activation steps.
- **Trial review (reported, not a live pipeline load):** 19 alerts and 111 matched bids were reviewed; 51 unique leads / 65 listings yielded 8 license-fit leads. All 8 are staged, not loaded: Clearview AI/NY State Police, Hawaii private-investment research renewal, NH DHHS AI SDLC, Claude Enterprise/South Carolina, Let Grow/Texas DOT, DPUC Rhode Island, Culpeper County Virginia, and Neshoba County hospital data warehouse. The Hawaii renewal would be Closed.
- **Plan:** Free Trial North America State & Local, 6:00 AM / 2:00 PM Central weekdays. API, MCP and CSV are quote-only; do not scrape.
- **Parser** (provisional until a real paid alert is captured):
  1. Labelled lead blocks, one row each, with `UniqueID = BP-<bid id>` and `Sol#` in Notes, so a lead also seen on SAM.gov or a portal merges instead of duplicating.
  2. Else BidPrime lead links.
  3. Else a `BP-EML-<msgId>` review pointer, so nothing is silently dropped.
- George signs in to BidPrime himself. No BidPrime password is stored anywhere.

## 6. Cloudflare app
- Static `site/` on **Cloudflare Pages** (project `gjh-rfps`), vanilla JS. The only server entry is the Pages Function `functions/api/[[path]].js` (Access JWT, `VIEWER_EMAILS`, fixed SELECTs). `rfps.gjh-inc.com` carries no mail records, so a Pages custom domain (proxied CNAME) is enough.
- Headers and CSP live in `site/_headers`. `connect-src` allows only `https://ocfumwfeqccdwoawqlmg.supabase.co`.
- **Gate:** Approved viewers complete the Cloudflare Access email PIN. The Pages Function (`functions/api/[[path]].js`) checks the Access JWT and `VIEWER_EMAILS`, then runs fixed read-only SELECTs with the service key, which stays a production Pages secret. Guests do not get a second OTP. Admin/dev (george@) uses Supabase Auth email OTP (`create_user: false`) with the `app_users` allowlist; RLS is the boundary for that path.
- **Current site:** Licenses, Projects, Pipeline (6 months) and Sources, with search/filters, a due-in-14-days highlight, and title links to the source. All values are rendered as text only. Phase 1 workspace reads are not live yet.

## 7. Repo layout
```
AGENTS.md README.md package.json .gitignore .dev.vars.example .github/workflows/ci.yml
docs/      ARCHITECTURE OPERATIONS SECURITY ROLLBACK BIDPRIME PIPELINE STATUS PHASE1_SPEC
config/ sources/ partners/      registry (parameters)
core/                           n8n-portable logic (unchanged from v2 + bidprime_alert)
lib/       core.mjs registry.mjs sinks/{index,supabase_store,clickup_plan,digest}.mjs viewer-api.mjs
n8n/       build.py deploy.py glue/            (workflows/ and backups/ are generated, gitignored)
supabase/  migrations/0001_init.sql … 0005_viewer_view_grants.sql; planned 0006_opportunity_core.sql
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
| `SUPABASE_SERVICE_KEY` / `SUPABASE_SERVICE_ROLE_KEY` | **n8n credential, GitHub secret, and the production Pages secret for `/api/*`. Local untracked env only. Never commit the value.** |
| `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` | GitHub secrets, for `supabase db push`. |
| `OPB_STORE` | `json` (default) or `supabase`. |
| `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` | Env only. The token needs Pages Edit; DNS Edit only for the one-time custom domain. |
| n8n API key | `secrets/n8n_api_key`, gitignored. |
| SAM key, Gmail, ClickUp | n8n credentials. |

## 9. CI / CD
- **CI:** `npm ci`, then `npm test` (site checks, secret scan, unit, n8n and SQL tests on PGlite), then `python3 n8n/build.py`.
- **CD** (manual, human-approved), in order:
  1. `supabase db push`
  2. `npm run db:seed`
  3. `npm run deploy:n8n` (stays inactive)
  4. `npm run deploy:pages`
  5. Verify.

## 10. Phases
| Phase | Deliverable | Status / exit |
|---|---|---|
| 1 | Repo, registry and pipeline port, `rfps` schema + RLS + ingest RPC + RFP compat, Supabase store, seed script, site skeleton, CI | In repo and pushed. `npm test` green. |
| 2 | Apply migrations to gjhtest, expose `rfps`, seed licenses/projects, n8n HTTP nodes -> `ingest_batch` (inactive), dry run | Partially reported, **unverified**. The reported 37 licenses / 10 projects are not read back; older notes say 9 projects. |
| 3 | Pages deploy + Access + Supabase OTP on `rfps.gjh-inc.com` | Deployed state and whether the viewer API is live are **unverified**. |
| 4a/4b | BidPrime alerts live, then webhook if approved | Trial mailbox reviewed; 8 leads staged but not loaded. API/MCP/CSV are quote-only. |
| 5 | Status and notes edits (`set_status` RPC sets `status_locked`), ClickUp and digest from DB, optional Sheet mirror, enable RFP sync trigger if wanted | Deferred. |
| 6 | Monitoring, backups, retention schedule (`purge_raw`), rollback drill | Deferred. |
| Workspace Phase 1 | Canonical opportunity/path model, read-only workspace, review/approval gates | Spec in `docs/PHASE1_SPEC.md`; `0006`+ not applied. Stop after PR 1 for review. |

## 11. Decisions (taken with recommendations; George may override)
1. gjh-rfps holds the whole pipeline and is authoritative for opportunities, paths, documents and decisions.
2. Keystone is downstream after a human pursue/qualify decision; it never approves, registers, submits or writes directly to `rfps`.
3. The Google Sheet is an optional mirror, off by default.
4. Status edits are phase 5; legacy `status`, `status_locked`, `clickup_task_id` and `drive_link` stay human-owned.
5. Raw payload retention is 90 days.
6. Supabase uses the existing project gjhtest, schema `rfps`, additive only.
7. BidPrime starts with email alerts; no scraping.
8. Static Cloudflare Pages remains the first-slice frontend.
9. Canonical opportunities have stable public IDs, aliases and paths; two same-kind paths are allowed.
10. Review and approval are against exact subject versions with four-eyes. Stale items stay visible in the review queue and block final approval, not review.
11. `0006`+ migrations are additive; `WORKSPACE_MODE=legacy` remains the default and rollback is a flag change.

Still open:
- RFP sync trigger: on or off?
- Who besides George goes on the allowlist?
- Apply for the BidPrime Integrations Module?
- Zoom Partner API credentials?
- Who staffs reviewer and approver roles for four-eyes?

## 12. GJH_platform alignment (reviewed)
`GJH_platform` is a Next.js/Supabase/Stripe starter, not an RFP domain model. It is useful for auth and UI patterns. The static Cloudflare site is retained for the first slice; a later frontend move can reuse the plain-fetch data layer. gjhtest's `profiles`, `users` and `handle_new_user` remain untouched. Do not reuse `public.profiles` for `rfps` roles without a separate design and approval.

## 13. Parameter-centric intake v2: mailboxes, login sites, documents, 6-month pipeline (t18u)

George's requirement: emails are added for RFP sourcing; websites are added with credentials and their RFPs are retrieved; documents (the RFP itself and related details) are saved by category; and there is a next-6-months pipeline of what to obtain and work on. Everything stays **configuration, not code**.

```mermaid
flowchart LR
  subgraph Registry["Registry (git, no secrets)"]
    MB["config/mailboxes/*.json<br/>gjh.mailbox.v1"]
    SR["sources/*.json<br/>gjh.source.v1 + auth + fetch + terms"]
    PT[partners/*.json]
  end
  subgraph Secrets["Credential stores (never git / DB)"]
    NC[n8n credentials<br/>by NAME]
    VA[Grok Bot vault<br/>by entry name]
  end
  MB -->|"n8n/build.py: one intake per mailbox"| MI[OPB - Mailbox Intake: address]
  MB & SR -->|"daily 12:00 UTC"| GHA["GitHub Actions daily-delta<br/>scripts/run-delta.mjs (secrets = Actions secrets)"]
  GHA --> CORE
  SR -->|fetch.mode api / rss / export| FW[OPB fetch workflows]
  SR -->|fetch.mode browser + terms.automation=allowed| BR["Browser runner (interface; Playwright worker later)"]
  NC -. credential_ref .-> MI & FW
  VA -. credential_ref .-> BR
  MI & FW & BR --> CORE["core/: route, parse, normalize, score, merge<br/>+ classifyDocument, documentsForMessage, pipeline6mo"]
  CORE -->|rpc/ingest_batch| OPP[(rfps.opportunities_license / projects)]
  CORE -->|"rpc/register_document (sha256 dedupe, versioning)"| DOC[(rfps.documents)]
  CORE -->|rpc/upsert_details| DET[(rfps.opportunity_details)]
  MI -->|attachments, links| ST[["Supabase Storage private bucket rfp-docs<br/>{track}/{category}/{unique_id}/v{version}/{filename}"]]
  ST --- DOC
  OPP & DOC & DET --> V6[rfps.v_pipeline_6mo]
  V6 --> SITE["rfps.gjh-inc.com<br/>Licenses, Projects, Pipeline (6 months), Documents panel"]
```

### 13.1 Mailboxes as config (`config/mailboxes/*.json`, schema `gjh.mailbox.v1`)
- **Fields:** `id`, `address`, `provider` (gmail / imap / outlook), `status` (active / pending / disabled), `credential_ref` (the **name** of an n8n credential, never a secret), `query` (extra provider search), `labels`, `feeds` (intakes and/or source ids it serves), `schedule.every_minutes`, `n8n.generate`.
- **Seeded mailboxes:**

  | Mailbox | Status | Role |
  |---|---|---|
  | `george@gjh-inc.com` | active | Already served by the three existing intakes, so `generate: false`. |
  | `consult@gjh-inc.com` | connected for trial review | BidPrime account mailbox; n8n credential still separate. |
  | `proj@gjh-inc.com` | pending | Project / partner mail. |
  | `reqsgjh@gmail.com` | pending | RFP-sourcing alerts. |
- `n8n/build.py` emits `n8n/workflows/mailbox_<id>.json` ("OPB - Mailbox Intake: <address>") for every mailbox with `generate: true`. Each one has a provider trigger (Gmail / IMAP / Outlook) carrying the credential **name**, a query derived from the sources it feeds, and one branch per track using the shared core.
- `deploy.py` only deploys keys listed in `config/pipeline.json → n8n.workflow_ids`, so a mailbox goes live only after George adds the credential in n8n and the key is added there (human step).
- **Adding a mailbox** = one JSON file + an n8n credential with the same name. No code change.

### 13.2 Websites with login as config (extends `gjh.source.v1`)
| Block | Fields |
|---|---|
| `auth` | `method` (none / form / sso / api_key / oauth), `credential_ref` (`n8n:<credential name>` or `vault:<Grok Bot vault entry>`), `login_url`, `mfa` (bool) |
| `fetch` | `mode` (email / api / rss / export / browser), `search_urls` / `params`, `pagination`, `rate_limit`, `document_selectors` |
| `terms` | `tos_url`, `automation` (allowed / alerts_only / export_only / prohibited / unknown), `reviewed_on`, `notes` |

- **Credentials never live in git or in Supabase plaintext.** The database stores only `credential_ref`, inside `rfps.sources.config`. The registry validator rejects secret-looking values (long random tokens, `password` / `secret` / `token` keys holding values, `sb_secret_`, JWTs).
- **Runners** (`lib/runners/`): `email`, `api`, `rss` and `export` are planned through n8n. `browser` is an **interface stub** whose real worker (Playwright on a separate host, credentials fetched by reference at run time) comes later. The runner refuses any source whose `terms.automation` is not `allowed`, and it honours `rate_limit`.
- **BidPrime** is `fetch.mode: email` (saved-search alerts) with `export` (CSV add-on) as fallback and `terms.automation: alerts_only`. It is never scraped.
- **Adding a login site** = copy `docs/templates/source_login_portal.json` into `sources/`, set `auth`, `fetch` and `terms`, and create the credential in n8n or the vault under the referenced name.

### 13.3 Documents and details by category (migration 0003, schema `rfps`, additive)
- **Category enum** `rfps.doc_category`: solicitation, amendment, q_and_a, pricing, specs_sow, forms_certs, submission, award, correspondence, other.
- **`rfps.documents`:**
  - Columns: `id`, `track`, `unique_id` (validated by trigger against the license or project table, since one FK cannot span two tables), `category`, `filename`, `mime`, `size_bytes`, `sha256`, `storage_provider` (supabase / r2 / external_link), `storage_path`, `source_url`, `source_message_id`, `fetched_at`, `version`.
  - Unique `(unique_id, sha256)` gives dedupe; the version increments per `(unique_id, category, filename)` when the content changes.
- **`rfps.opportunity_details`:** one jsonb row per `(track, unique_id, category)`. Category enum `rfps.detail_category`: contacts, dates, requirements, evaluation, set_aside, licenses, pricing, other. Upserted by merge, with source and timestamp.
- **RPCs (service role only):** `rfps.register_document(...)` (dedupe and version) and `rfps.upsert_details(...)`. **RLS** is the same allowlist model: authenticated users on `rfps.app_users` may `SELECT`; nobody but the service role writes.
- **Storage:** Supabase Storage **private** bucket `rfp-docs`, path `{track}/{category}/{unique_id}/v{version}/{filename}`.
  - Storage policy: allowlisted users may read objects in `rfp-docs`. The site uses short-lived signed URLs; uploads use the service role.
  - Cloudflare R2 is the documented alternative (`storage_provider = r2`). Its credentials stay in `secrets/` and n8n credentials.
- **Classifier** (`core/85_documents.js`, n8n-portable): category from filename, subject and the first text of the document, using ordered regex rules (award beats amendment beats Q&A ...), plus a `safeFilename` and `storagePath` builder and sha256 dedupe in `dedupeDocuments`.
  - `documentsForMessage(msg, attachments)` routes the message through the registry to find the opportunity `unique_id` and returns upload plans.
  - The `OPB - Document Capture` workflow (generated, inactive, not in `workflow_ids` yet) downloads Gmail attachments, classifies them, uploads them to Storage, and calls `register_document`.

### 13.4 Six-month pipeline
- **Core** `pipeline6mo(rows, now)` keeps open license rows and open project rows whose due or expected date falls in `[today, today + 6 months)`, plus **undated active projects** (Registered / Qualified / Proposal / PoC stage).
  - It ranks them by `priority = FitScore + urgency bonus` (≤14 days +15, ≤30 days +10, ≤60 days +5) and buckets them by month (Dec 2026 – May 2027), with "Undated (active)" as the last bucket.
  - It derives a `next_action`, for example "Submit RFP response by 2027-01-04" or "Follow up on Zoom DR approval".
- **SQL** `rfps.v_pipeline_6mo` (`security_invoker`) is the same rule set for the site.
- **Site:** new "Pipeline (6 months)" tab (monthly sections) and a Documents panel per opportunity (documents by category with signed links, plus details).
- **Current list:** `/workspace/gjh-rfps-arch/pipeline_6mo.md`, generated from the local store and kept out of git because it holds real data.

### 13.5 Daily delta in the repo (GitHub Actions, primary scheduler; n8n optional)
All intake / fetch / classify / ingest code lives in this repo:
- `core/` holds the logic.
- `lib/runners/` holds the fetch adapters: Gmail REST, SAM.gov, plus RSS / export / browser stubs.
- `lib/delta/` holds the orchestrator and state.

`.github/workflows/daily-delta.yml` runs `npm ci && npm test && node scripts/run-delta.mjs` every day at 12:00 UTC (06:00 CST) and on `workflow_dispatch` (dry run by default). It uses `concurrency: gjh-rfps-daily-delta` with no cancel and Node 22.

1. **Plan.** Every mailbox and non-email source is passed through the runner interface. A target is skipped, with its reason written to the job summary, when it is disabled, its terms are not allowed, its secret is missing, or its budget is used up.
2. **Fetch since cursor.** Cursors live in `rfps.source_cursors`: Gmail `after:<epoch>`, SAM `postedFrom` = last ok date. SAM.gov is capped at **1 call/run and 1/day** (`sources/sam_gov.json → rate_limit.budget.github_daily_delta`; the total with n8n monitor 1 + change detection 2 + reserve 6 stays ≤ 10/day). The budget is counted even when a call fails.
3. **Pipeline.** `core.runPipeline` (same code as n8n) does route, parse, normalize, filter, merge and score.
4. **Delta.** `core.computeDelta` compares content hashes (volatile fields excluded) with `rfps.opportunity_hashes` and classifies each row as new / changed / closed / reopened / unchanged. On the first run the current store is used as the baseline.
5. **Write.** Only delta rows go through `rpc/ingest_batch`; matching change_log rows are written too.
6. **Documents.** Attachments are downloaded, sha256-hashed, registered through `rpc/register_document` (dedupe and versioning), and then uploaded to `rfp-docs`. Document links are registered as `external_link`.
7. **Persist and report.** The run records `rfps.runs`, `rfps.source_runs`, cursors and hashes, then writes a markdown summary to `$GITHUB_STEP_SUMMARY`.

Run modes:
- `--dry-run` reads only: it writes nothing and spends no SAM budget.
- `--local` uses the JSON store and state under `data/`.
- `--only` limits the run to the listed targets.

Secrets come only from GitHub Actions secrets (see `docs/OPERATIONS.md#github-actions-secrets`). n8n stays optional and complementary; enable only one writer per mailbox to avoid double polling (it is idempotent anyway).

### 13.6 What stays human-approved
- Adding n8n credentials and activating mailbox / document workflows.
- Applying `apply_03_documents_pipeline.sql` and any later migration, including `0006`+.
- Creating the Storage bucket (included in 0003, guarded).
- Redeploying the site.
- Changing `WORKSPACE_MODE`, loading staged leads, or calling Keystone.
- Any portal login automation; that requires `terms.automation: allowed`, recorded with the date it was reviewed.

### 13.7 Website directory and monitor (sheets → `sources/sites/` → `rfps.sources`)
- Spreadsheets of procurement sites are imported by `scripts/import-site-sheets.mjs` (details in `docs/RUNNERS.md`). Each site is a `gjh.source.v1` file with platform, jurisdiction, access (public / registration recommended / login required), alert and RSS hints, terms stance and a health snapshot.
- Migration `0004` adds health, `final_url`, `last_checked`, `fingerprint`, `credential_ref` and related columns to `rfps.sources`. It adds `rfps.upsert_sites`, `rfps.record_source_health` and the view `rfps.v_source_health`.
- Only **working or redirected** sites are enabled. Bot-walled sites are disabled candidates for a human or browser check, and broken ones are report-only.
- The daily delta re-checks health and fingerprint (polite, robots-aware) and logs URL/status changes to `change_log`.
- **One GJH vendor identity, one credential *name* per platform:** `vault:gjh-portals` (consult@gjh-inc.com) is the default for login sites; PlanetBids portals share the vendor login `vault:planetbids-reqsgjh` (reqsgjh@gmail.com) via `portal_identity.platform_credentials`. Secrets and bid PINs are never stored.
