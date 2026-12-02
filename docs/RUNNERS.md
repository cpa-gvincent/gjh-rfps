# Fetch runners and login sites

`lib/runners/index.mjs` plans every target before anything is fetched. A target is either a mailbox from `config/mailboxes/*.json` or a source from `sources/*.json`.

| mode | adapter | status |
|---|---|---|
| email | `lib/runners/gmail.mjs`: Gmail REST, OAuth refresh token from an Actions secret, `after:` cursor, attachments | implemented |
| api | `lib/runners/sam.mjs`: SAM.gov, daily budget from `rate_limit.budget.github_daily_delta` | implemented (SAM only) |
| rss | none | stub: source disabled today |
| export | none | manual or integration drop (BidPrime CSV export) |
| browser | none | **interface stub only**; refuses unless `terms.automation = "allowed"` |

## Adding a website that needs a login
1. Copy `docs/templates/source_login_portal.json` to `sources/<id>.json`.
2. Fill in `auth`:
   - `method`: form, sso, api_key or oauth.
   - `credential_ref`: `gh:<SECRET>` for Actions, `n8n:<credential name>` for n8n, or `vault:<entry>` for human-mediated use.
   - `login_url` and `mfa`.
3. Fill in `fetch`: `mode`, `search_urls`, `params`, `pagination`, `rate_limit`, `list_selectors` and `document_selectors`.
4. Read the site's terms and set `terms.automation` and `terms.reviewed_on`. Prefer the site's own alert emails, RSS or export; use `browser` only when the terms allow it.
5. Create the credential under exactly that name (Actions secret, n8n credential or vault entry). **Never put a password, token or cookie in the repo or in Supabase.**
6. Run `npm test`. The registry validator rejects secret-looking values, bad references, and browser mode without `allowed` terms.

## Browser worker (later)
A separate Playwright worker would implement `RUNNERS.browser.fetch`. Its rules:
- Resolve the credential reference at run time.
- Log in once per run and honour `rate_limit`.
- Stop on CAPTCHA or MFA and report it as "needs George".
- Extract list rows into records with `list_selectors`.
- Download documents matched by `document_selectors`, classify them, and register and upload them like email attachments.

The worker never runs on a site whose terms forbid automation. BidPrime is `alerts_only`: saved-search emails plus sanctioned export or integrations, never scraping.

## Website sources from spreadsheets (`sources/sites/`)
`scripts/import-site-sheets.mjs` turns the shared procurement-site sheets (CSV exports; raw copies are kept outside git in `/workspace/gjh-rfps-arch/site_sheets/`) into `sources/sites/<id>.json` (`gjh.source.v1`, `fetch.mode: page`, `parser: none`). It is **re-runnable**: it fully regenerates `sources/sites/`, so a site that breaks drops out. Each run:

Sheets may be CSV or TSV (`name`,`url`), several sheets are merged by canonical URL, and a later sheet that repeats earlier rows adds nothing. **Not-a-source rules** (`EXCLUDE_RULES` in `lib/monitor/sites.mjs`) drop FAR text, single-bid/notice pages, PDFs, Q&A/response pages, closed/previous/awarded/prior-to archives, how-to guides, NIH grant notices, nyc.gov SBS BIDs and event pages; each is recorded with its reason in `config/site_exclusions.json` and never enabled. When one agency (registrable host, e.g. `chandleraz.gov`) has several URLs only the best listing is kept (healthy first, then the most listing-like URL); list an agency key in `_allow_multiple_urls` of `config/site_overrides.json` to keep several. Site ids stay stable when a later rule removes a sibling URL. Passing `--baseline-sql <earlier apply file>` writes a delta apply (changed rows + disable updates, no schema) such as `apply_05_sources_sheet2.sql`; rows already in the database are disabled with `config.excluded_reason`, never deleted. Checks younger than 24 h are reused; `--recheck` forces a fresh polite check.
1. **Normalize + dedupe:** canonical URL (no tracking params, `www`, trailing slash), and drops rows already covered by `sources/*.json`.
2. **Exclude non-listings:** FAR text, single grant notices and how-to pages.
3. **Detect** platform, state and level, using `config/site_overrides.json` for hand-maintained facts.
4. **Check** with a polite GET:
   - honest user agent (`GJH-RFP-Monitor/1.0`);
   - robots.txt respected, fetched once per host;
   - 4 requests in parallel, 2 s between hits on one host, 15 s timeout, no cookies, no login.
5. **Classify** each site as `working`, `redirected` (the URL is updated), `broken`, `needs_browser_check` (bot wall / 403 / TLS or cookie challenge) or `robots_disallowed`.
6. **Write sources and the report:**
   - `working` and `redirected` become enabled sources.
   - `needs_browser_check` and `robots_disallowed` become disabled candidates.
   - `broken` goes only to `sites_report.md` and `apply_04_sources.sql`; it is inserted into the DB never, and only updated if it is already there.

The daily delta (`lib/monitor`) re-checks every enabled site: health, final URL and a **content fingerprint** (sha256 of the normalized listing text plus bid-like links).
- Status and URL changes go to `rfps.change_log` as `SRC:<id>` with `source.health` / `source.url`.
- A redirect updates `rfps.sources.url`.
- A fingerprint change is recorded in `rfps.sources.fingerprint_changed_at` and counted in the job summary.
- Nothing is extracted from these pages yet: that needs a per-platform parser plus a terms review (`terms.automation` stays `unknown`).

### One shared credential for every login site
`config/pipeline.json → portal_identity` names **one** identity for all portals: `consult@gjh-inc.com`, credential reference `vault:gjh-portals`.
- Every site that needs a login sets `auth.credential_ref` to exactly that name. The validator fails the build if a site uses any other name.
- **Only the name is stored** (repo and `rfps.sources.credential_ref`). The password lives only in the Grok Bot vault, or later in the GitHub Actions secrets `PORTAL_LOGIN_USER` / `PORTAL_LOGIN_PASSWORD`, never in git or the DB.
- **Genuine use:** George registers `consult@gjh-inc.com` as a real vendor on each site that asks for it, with real company details. There are no shared sessions, cookies or tokens and no account sharing across people, and each site's terms are followed.
- A site is automated beyond the daily health check only after its `terms.automation` is reviewed and set to `allowed`.
- PlanetBids, for example, is one registration per agency portal. BidNet, Bonfire, OpenGov and DemandStar are one account each.
