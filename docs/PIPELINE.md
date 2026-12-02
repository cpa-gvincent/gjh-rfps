# Pipeline internals (v2)

```mermaid
flowchart LR
  subgraph Registry["Registry (parameters)"]
    S[sources/*.json]; PT[partners/*.json]; TR[config/tracks/*.json]; PC[config/pipeline.json]
  end
  subgraph Intake
    G1[Gmail: portal alerts] --> I1
    G2[Gmail: Zoom DR + license mail] --> I2
    G3[Gmail: partner threads] --> I3
    SAM[SAM.gov API, 1 call/day] --> I4
  end
  I1[OPB - Portal Email Intake] & I2[OPB - Email Intake] & I4[OPB - SAM.gov Monitor] --> CORE
  I3[OPB - Partner Projects Intake] --> CORE
  CORE["core/*.js<br/>route → parse → normalize → filter → score → merge"] --> STORE[(OpportunityStore<br/>Supabase rfps · JSON local · Sheet mirror optional)]
  Registry -. injected as REGISTRY .-> CORE
  STORE --> LIC[Licenses tab] & PRJ[Projects tab] & CL[ChangeLog]
  STORE --> CD[OPB - Change Detection] --> CL
  STORE --> CU[OPB - ClickUp Sync] --> CUL[ClickUp: Curated list · Partner Projects list]
  STORE --> DG[OPB - Daily Digest 7:00 CT]
```

## Principles
- **One logic, two runtimes.**
  - `lib/core.mjs` runs `core/*.js` in a Node `vm` sandbox with `REGISTRY` injected.
  - `n8n/build.py` prepends the same `const REGISTRY = …` plus the core bundle to every Code node.
  - A test that passes locally therefore exercises the production code.
- **Parameter-centric.** Routing, parsing choices, UID templates, filters, scoring weights, thresholds, statuses, ClickUp IDs and schedules all live in JSON.
- **Separate tracks.** Licenses and Projects have their own columns, status sets, scoring models, sheet tabs and ClickUp lists. `reclassify` moves mis-filed rows between them.

## Processing steps
1. **Route.**
   - Each email is matched to the most specific source by sender, subject regex and exclusions.
   - GJH-sent mail to a partner domain, or mail whose subject matches the partner's regex, counts as that partner's thread.
2. **Parse.** `PARSERS[source.parser]` turns the message into rows. Examples: `zoom_dr`, `partner_thread`, `sam_api`, and the legacy portal parsers.
3. **Normalize and filter.**
   - Dates are converted to ISO.
   - License rows need a license signal plus an allowed NAICS/PSC code.
   - Project program and enablement signals are kept but capped.
4. **Merge and dedupe.**
   - Alias keys: `UniqueID`, `ZOOMDR:<n>`, `SOL:<solicitation#>`, `PRJ:<partner>:<customer>`, `PREF:<partner>:<ref>`.
   - Messages are applied oldest first, and out-of-order events are ignored.
   - A more specific engagement type upgrades the row. For example, a co-sell becomes a services registration.
   - Each tracked-field change writes a ChangeLog row.
5. **Score.**

   | Track | Weights | Thresholds | Adjustments |
   |---|---|---|---|
   | License | license match 25, set-aside 15, vehicle 15, value 10, time 10, relationship 10, competition 10, effort 5 | curate ≥ 70, review ≥ 40 | +10 for a registered partner deal; −10 if denied or returned; capped at 39 if the set-aside makes GJH ineligible |
   | Project | partner priority 20, stage 20, customer named 15, value 10, recency 10, partner engaged 10, effort 5, strategic fit 10 | curate ≥ 65, review ≥ 35 | program and enablement signals capped at 45 |

6. **Status.**
   - Past-due license rows with no win are set to `Closed` with an `AUTO-CLOSED` note.
   - Rows with no due date that are more than 45 days old are flagged `STALE`.
   - A partner Denied closes the row. Approved or RFP Participant re-opens it, unless it is past due.

## Adding a source (website, portal, feed)
1. Copy the closest file in `sources/`, for example `sources/bonfire.json`.
2. Set `id`, `match.senders` (or `api`/`rss` settings), `parser`, `intake` and `uid.template`.
3. If the format is new, add `PARSERS.<name>` in `core/10_parsers.js` and a fixture plus test in `tests/`.
4. Run `npm test && npm run run:local && npm run deploy:n8n`. The Gmail queries in n8n are regenerated from the registry.

## Adding a partner
1. Create `partners/<id>.json` (`gjh.partner.v1`) with `priority`, `sender_domains`, `project_signals` and `unknowns`.
2. Add a `sources/<id>_partner.json` with `parser: partner_thread` and `intake: partner_projects_intake`.
3. The partner then shows up in scoring, the Projects tab, the digest and ClickUp with no code change.

## Database path
- All persistence goes through the `OpportunityStore` interface in `lib/sinks/index.mjs`: `load`, `saveAll`, `appendChanges` and `describe`.
- `JsonFileStore` (local default) and `SupabaseStore` (`OPB_STORE=supabase`, schema `rfps`, writes via `rpc/ingest_batch`). The Google Sheet is an optional n8n mirror.
- Core logic, the registry and tests are unchanged by the store choice. See `docs/ARCHITECTURE.md` §3-4.
