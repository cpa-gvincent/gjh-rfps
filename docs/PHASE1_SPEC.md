# Opportunity workspace — Phase 1 domain and migration specification

Status: approved for PR 0 (documentation) and PR 1 (additive `0006` plus PGlite tests).
Last updated: 2026-12-03, America/Chicago.
Scope: design and staged implementation. No gjhtest or production migration, backfill, BidPrime lead load, feature-flag change, Keystone call, registration or submission is approved by this document.

## 1. Purpose and boundaries

The workspace needs one durable record per real opportunity, while the legacy license and project rows, views and API responses keep working during the transition. The design is additive, reversible by feature flag, and auditable.

- `gjh-rfps` remains authoritative for opportunities, paths, documents, evidence, decisions and approvals.
- Keystone is downstream. It may analyse a human-selected opportunity and return proposals, evidence and drafts. It never approves, registers, submits or writes directly to `rfps`.
- The existing static Cloudflare Pages frontend and fixed `/api/*` reads remain the first-slice UI.
- Legacy `status`, `status_locked`, `clickup_task_id` and `drive_link` remain human-owned.
- No automatic merge may combine two canonical opportunities. A merge is a human-confirmed record.

## 2. Canonical model

### 2.1 Core identity (migration `0006`)

| Table | Purpose |
|---|---|
| `rfps.opportunity` | One durable decision unit. Carries a stable `public_id`, primary `track`, title, lifecycle, merge pointer and soft-delete fields. |
| `rfps.opportunity_alias` | Maps one legacy row `(track, unique_id)` to exactly one canonical opportunity. |
| `rfps.opportunity_path` | A route through which an opportunity is pursued. Carries a stable `public_id`, kind, stage, label and soft-delete fields. One opportunity may have two or more paths of the same kind. |
| `rfps.opportunity_source` | A source listing or external identifier, optionally attached to a path. Prevents the same source record being attached twice. |

### 2.2 Workspace records (migration `0007`)

| Table | Purpose |
|---|---|
| `rfps.milestone` | Dated events: posting, questions, site visit, response, award, expiry. |
| `rfps.document_asset` | Logical document independent of versions. |
| `rfps.document_version` | Immutable content version with hash, MIME, size, storage location and source provenance. |
| `rfps.document_legacy_link` | Maps a legacy `rfps.documents` row to a canonical asset/version without changing the legacy row. |
| `rfps.document_link` | Links a document version to an opportunity, path, milestone or requirement. One version may link to several paths. |
| `rfps.evidence` | A cited passage or exact source location supporting a claim. |
| `rfps.fit_assessment` | One versioned analysis result with score, rationale, model and run. |
| `rfps.fit_gap` | An explicit missing or failing requirement, with severity, mandatory flag and evidence. |
| `rfps.partner_plan` | Partner involvement, eligibility and deal-registration state. |
| `rfps.blocker` | A concrete unresolved issue with owner, status and resolution evidence. |
| `rfps.staleness` | An active signal that the current analysis or document basis is out of date, including a replacement version when one exists. |
| `rfps.analysis_run` | Keystone or local analysis attempt, inputs, version and outcome. |
| `rfps.activity_event` | Append-only human and system activity for the workspace timeline. |

### 2.3 Review and delivery records (later migrations)

`rfps.app_user_role`, `rfps.review_gate`, `rfps.review_action`, `rfps.outbox_event`, `rfps.draft`, `rfps.draft_version`, `rfps.merge_candidate`, capability profiles and the full requirement register arrive after the read-only slice.

## 3. Identity and URL rules

### 3.1 Public identifiers

- Backfilled opportunities use `OPP-L-<stable suffix>` or `OPP-P-<stable suffix>` according to the source track; the suffix is uppercase alphanumeric and does not reuse the raw legacy key.
- New opportunities use `OPP-<12 uppercase hex characters>`.
- Backfilled paths use `PTH-L-<stable suffix>` or `PTH-P-<stable suffix>` according to the path kind.
- New paths use `PTH-<12 uppercase hex characters>`.
- `public_id` is unique across all rows, including soft-deleted rows. It is immutable and is never reused.
- Internal joins use UUID keys. Public IDs appear in URLs, exports and human discussion.

Stable URLs:

- Opportunity: `/opportunities/{opportunity_public_id}`
- Path: `/opportunities/{opportunity_public_id}/paths/{path_public_id}`
- Review route: `/opportunities/{opportunity_public_id}/paths/{path_public_id}/review/{review_id}`

A title change, stage change, source change or new document must not change these URLs.

### 3.2 Aliases

- `(track, legacy_unique_id)` is unique in `opportunity_alias`.
- A legacy row maps to one canonical opportunity, not several.
- An opportunity may have several aliases, including aliases from different tracks after a human-confirmed merge.
- An alias is not a path. Aliases preserve legacy identity; paths describe how the work is pursued.

### 3.3 Paths

- `public_id` is unique and immutable.
- There is no unique constraint on `(opportunity_id, kind)`. Two license paths, two project paths, or one of each may coexist.
- At most one non-deleted path per opportunity is marked primary.
- A path may remain after its opportunity is closed, but soft-deleted paths are hidden from normal readers.
- A cross-track merge requires a human-confirmed `merge_candidate`; the migration never performs fuzzy or automatic merges.

### 3.4 Soft deletion

- `opportunity` and `opportunity_path` use `deleted_at` plus a non-empty `deleted_reason`.
- Soft-deleted rows and their child aliases, paths and sources are hidden from allowlisted readers.
- Soft deletion does not free a public ID, alias key or source external key.
- Hard deletion is not part of the workspace workflow.

## 4. Lifecycle, stage and queues

### 4.1 Independent dimensions

These are separate fields, not one status:

1. Opportunity lifecycle: `signal`, `reviewing`, `pursuing`, `submitted`, `won`, `lost`, `no_bid`, `closed`.
2. Path stage: track-specific progression such as `identified`, `qualifying`, `registered`, `proposal`, `poc`, `negotiation`, `submitted`, `awarded`, `not_pursued`, `closed`.
3. Evidence state: the current fit assessment, its gaps, and whether the response deadline is confirmed and cited.
4. Blocker state: zero or more open blockers.
5. Staleness: zero or more active staleness records.
6. Review state: open gates and recorded review actions.
7. Approval state: open approval gates and their exact subject versions.

An opportunity may be `pursuing`, `stale`, `blocked` and `needs_evidence` at the same time. A stale or blocked flag must not be inferred from lifecycle.

### 4.2 Queue predicates

- `due_soon`: active confirmed response deadline within 14 days.
- `review_queue`: any open review gate; active staleness with a replacement version; open mandatory gap; unconfirmed or uncited response deadline; or an open blocker that needs a human decision. Stale items remain visible here.
- `stale`: active `staleness` row. This is an approval blocker, not a reason to hide the item from review.
- `blocked`: open `blocker` row.
- `ready_for_approval`: an open approval gate, the current subject version has the required accepted review, and there is no active staleness, no open blocker, no open mandatory gap and no unconfirmed response deadline.
- `ready_for_review` is not a separate hidden queue. `review_queue` is the review surface; `ready_for_approval` is the final gate.

### 4.3 Stale items with a replacement version

This resolves the workflow gap in the first draft: a new amendment makes the current basis stale, but reviewers still need a visible route to review the replacement.

- Every `staleness` row records `subject_kind`, `subject_version_id`, `reason`, `detected_at`, optional `replacement_version_id`, `status`, `cleared_at` and `cleared_by`.
- A stale item with `replacement_version_id` appears in `review_queue` with reason `stale_replacement`.
- The row exposes the path URL and the replacement review URL. Opening it shows the current basis and the replacement side by side, including the amendment, changed deadline and changed requirements.
- The review route remains enabled while the stale flag is active. The route displays a persistent "stale basis" banner; it is not hidden behind the stale flag.
- Final approval is blocked while the stale flag is active. The approval action is disabled with the reason "review the replacement basis first".
- A reviewer records one of:
  - `accept_replacement`: the replacement becomes the current basis and staleness is cleared;
  - `reject_replacement`: the current basis remains and staleness is cleared with the rejection reason;
  - `acknowledge_stale`: the reviewer records that no replacement is available and clears the flag with a reason.
- All actions record `subject_version_id`, `replacement_version_id` when applicable, actor, role, reason and timestamp.
- The stale item disappears from `review_queue` only when the action is recorded and the applicable review gate is resolved. It enters `ready_for_approval` only when the final approval conditions in §4.2 are also met.

### 4.4 Review and approval controls

- Reviews and approvals are against an exact `subject_version_id`, never "latest".
- The reviewer cannot be the author, editor or submitter of that version.
- The approver cannot be the requester, author, editor, submitter or reviewer for that version.
- A new document or analysis version creates a new review requirement. It does not silently clear an older review.
- Approval does not imply registration or submission. Those remain separate human actions.

## 5. Documents, evidence and storage

- Legacy `rfps.documents`, `rfps.opportunity_details`, the document trigger and existing storage paths remain in place and are not rewritten by `0006`.
- `document_asset` groups versions. `document_version` rows are immutable; a changed file creates a new version with a new SHA-256.
- `document_legacy_link` maps legacy document IDs to canonical versions. The legacy document remains readable.
- `document_link` attaches a version to a path, milestone or requirement. One version can serve several paths, including two same-kind paths.
- Supabase Storage remains the canonical store for captured documents. Keystone receives a controlled copy or signed access, not the only copy.
- Evidence stored by Keystone must cite a document version and an exact passage. An uncited model claim is a draft, not evidence.
- A new document is not automatically accepted as the current basis. Acceptance is a recorded review action.

## 6. Security and access

- RLS is enabled on every new table.
- `anon` has no access.
- `authenticated` may `SELECT` only when `rfps.is_app_user()` is true and the row and its parent opportunity are not soft-deleted.
- `service_role` performs writes through service-only functions or controlled migrations. Browser clients never write directly.
- `authenticator` changes require a separate approval; the first slice hardcodes the viewer role.
- The site reads fixed SELECTs. No arbitrary table, column or RPC path is exposed.
- Secrets stay in n8n credentials, GitHub Actions secrets, the vault and the production Pages secret. Credential references in data are names only.

## 7. Migration plan

### 7.1 `0006_opportunity_core.sql` (PR 1)

Adds only:

- `rfps.opportunity`
  - `id uuid` primary key, `public_id text` unique and immutable, `track`, `title`, `lifecycle`, `canonical_url`, `merged_into_id`, `deleted_at`, `deleted_reason`, `created_at`, `updated_at`.
  - Checks for public-ID format, non-empty delete reason and no self-merge.
  - Indexes for track/lifecycle and merge lookup.
- `rfps.opportunity_alias`
  - `id uuid`, `opportunity_id`, `track`, `legacy_unique_id`, `source_id`, `is_primary`, `created_at`.
  - Unique `(track, legacy_unique_id)` and at most one primary alias per opportunity.
- `rfps.opportunity_path`
  - `id uuid`, `public_id` unique and immutable, `opportunity_id`, `kind`, `label`, `stage`, `is_primary`, `deleted_at`, `deleted_reason`, `created_at`, `updated_at`.
  - No unique `(opportunity_id, kind)`; at most one non-deleted primary path per opportunity.
- `rfps.opportunity_source`
  - `id uuid`, `opportunity_id`, optional `path_id`, `source_id`, `external_id`, `url`, `is_primary`, `first_seen_at`, `last_seen_at`, `deleted_at`, `deleted_reason`.
  - Unique `(source_id, external_id)` when both are present; a path must belong to the same opportunity; at most one non-deleted primary source per opportunity.
- Triggers for `updated_at`, immutable public IDs, and exact access policies.
- Grants: `SELECT` to `authenticated`, all to `service_role`, none to `anon`.

`0006` does not add documents, evidence, review, Keystone or backfill objects.

### 7.2 `0007_documents_evidence.sql`

Adds `milestone`, document assets/versions/links, evidence, fit assessment/gaps, partner plan, blocker, staleness, analysis run and activity event. It leaves the legacy document trigger untouched.

### 7.3 `0008_opportunity_views.sql`

Adds security-invoker views:

- `v_opportunity_workspace`
- `v_opportunity_paths`
- `v_review_queue` (including `stale_replacement` and its replacement URL)
- `v_approval_queue`
- `v_document_index`

Legacy views stay unchanged.

### 7.4 `0009_opportunity_backfill.sql`

- One canonical opportunity per legacy `(track, unique_id)`.
- One alias per legacy row.
- One path per legacy row, with the same stable public ID on rerun.
- No merges.
- No overwrite of human-owned legacy fields.
- Re-running creates only missing rows.

### 7.5 `0010_opportunity_review.sql`

Adds app roles, review gates/actions, merge candidates, drafts and outbox events. Four-eyes checks are enforced here and in the API.

### 7.6 `0011_keystone_link.sql`

Adds Keystone external IDs, analysis-run links and the outbox contract. No Keystone write path to core tables.

## 8. Backfill, parity and rollback

- `WORKSPACE_MODE=legacy` remains the default until parity is proven.
- `WORKSPACE_MODE=canonical` serves the new workspace reads.
- Legacy `/api/licenses`, `/api/projects`, `/api/pipeline` and `/api/sources` responses are compared with golden snapshots before cutover.
- Backfill runs in a transaction, is deterministic and idempotent, and never overwrites canonical fields or human-owned legacy fields.
- The first backfill reports counts by track, aliases created, paths created and skipped rows.
- Rollback is a feature-flag change. No data is deleted.

## 9. Keystone and outbox

- Keystone may receive an `outbox_event` for a human-selected opportunity/path and return a proposal with citations.
- The adapter polls `POST /api/v1/rfps/{id}/agent-runs` and `GET /api/v1/agent-runs/{id}` initially; Keystone's documented API has no webhook.
- Returned content is `pending_review`. It cannot update lifecycle, approve, register or submit.
- Every returned claim must cite a retrieved passage or be marked as unsupported.
- Outbox events include an idempotency key; retries are safe.
- Any live Keystone call, credential, registration or submission needs separate approval.

## 10. Verification fixture and tests

Synthetic fixture `OPP-SYN-001` has:

- two paths, `PTH-SYN-RESALE` (license) and `PTH-SYN-DELIVERY` (project);
- one shared issuer PDF and separate source listings;
- a mandatory ISO gap;
- partner eligibility evidence;
- an amendment that moves the deadline and adds a SOC requirement.

Expected state after the amendment:

- lifecycle `pursuing`;
- `due_soon=true`;
- `needs_evidence=true`;
- `stale=true`;
- `blocked=true`;
- `ready_for_review`/approval false;
- `review_queue` contains the `stale_replacement` route;
- after reanalysis and recorded replacement review, stale clears but approval remains blocked until the mandatory gap and blocker are resolved.

PGlite tests for PR 1 cover:

- migration applies cleanly on top of `0001`–`0005`;
- unique public IDs, aliases and source external IDs;
- stable path IDs across stage/label updates and immutable public IDs;
- two paths of the same kind;
- one primary path/alias/source;
- soft deletion hides the opportunity and its children from allowlisted readers;
- anon blocked, stranger sees nothing, allowlisted reads, authenticated writes rejected, service role writes;
- existing migrations and legacy tables still pass.

## 11. PR sequence and approval gates

| PR | Content | Approval |
|---|---|---|
| 0 | This specification plus reconciled `STATUS.md` and `ARCHITECTURE.md` | Documentation only |
| 1 | Additive `0006` plus PGlite tests | Local tests only; no live apply |
| 2 | `0007` documents/evidence | Separate approval |
| 3 | `0008` views | Separate approval |
| 4 | `0009` backfill | Separate approval; dry run first |
| 5 | Read API and site read-only workspace | Separate approval |
| 6 | Keystone adapter, disabled | Separate approval |
| 7 | Review writes and drafts | Separate approval |
| 8 | Live Keystone, registration or submission | Separate approval |

Stop after PR 1 for George's review. This approval covers repository documentation, additive SQL and local tests only.

## 12. Unverified live state

The following are not verified from this checkout and must not be treated as facts until read back from gjhtest:

- which of `apply_03`, `apply_04`, `apply_05` and `apply_06` are applied;
- the reported 37 licenses;
- the reported 10 projects;
- the live credentials table and encrypted BidPrime credential;
- the deployed Pages API and Access configuration;
- the current `rfps.sources` counts.

The repository's `0005_viewer_view_grants.sql` exists and grants `service_role` `SELECT` on `v_licenses_open`, `v_projects_open` and `v_pipeline_6mo`. It does not change RLS.
