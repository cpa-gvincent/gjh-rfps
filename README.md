# gjh-rfps

GJH Inc opportunity pipeline and RFP site: government bids, partner deal registrations (Zoom first) and partner projects (OpenAI, Anthropic, Omnissa, Databricks, Snowflake).

```
sources (Gmail portal alerts, BidPrime, SAM.gov, partner threads) → n8n (core/ logic) → Supabase gjhtest, schema rfps → rfps.gjh-inc.com (Cloudflare Pages)
```

- Architecture: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) · Pipeline internals: [docs/PIPELINE.md](docs/PIPELINE.md)
- Operations: [docs/OPERATIONS.md](docs/OPERATIONS.md) · Security: [docs/SECURITY.md](docs/SECURITY.md) · Rollback: [docs/ROLLBACK.md](docs/ROLLBACK.md) · BidPrime: [docs/BIDPRIME.md](docs/BIDPRIME.md)
- Agent rules and repo map: [AGENTS.md](AGENTS.md) · Current status: [docs/STATUS.md](docs/STATUS.md)

## Quick start
```bash
npm ci
npm test                 # site checks, secret scan, unit + n8n + SQL (PGlite) tests
npm run run:local        # local JSON store in data/ (gitignored)
npm run db:seed:dry      # what would be loaded into Supabase
# Site (site/): Licenses, Projects, Pipeline, Sources — see AGENTS.md
```

## Add a source or partner
Copy the closest `sources/*.json` (or `partners/*.json`), set `match`, `parser`, `intake`, `uid.template`; add a parser + synthetic fixture only for a new format; `npm test`.

## Daily delta (GitHub Actions)
`.github/workflows/daily-delta.yml` runs `scripts/run-delta.mjs` every day at 12:00 UTC (06:00 CST). It fetches each configured mailbox and API source since its last cursor, computes the new / changed / closed delta by content hash, ingests the delta into Supabase, files documents by category into Storage, and posts a job summary. The required secrets are listed in `docs/OPERATIONS.md#github-actions-secrets`. Mailboxes live in `config/mailboxes/*.json`; login sites in `sources/*.json` (`auth` / `fetch` / `terms`, see `docs/RUNNERS.md`).
