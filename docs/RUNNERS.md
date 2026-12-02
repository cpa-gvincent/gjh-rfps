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
