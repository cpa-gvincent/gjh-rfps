# Security and privacy

## Data classification
Opportunity rows include partner deal registrations, customer names, deal amounts and partner program terms: **confidential business data**. Nothing is public; the site is gated twice (Cloudflare Access + Supabase Auth allowlist) and the database enforces RLS.

## Controls
- **Keys:** browser = anon/publishable key only. Service/secret key = n8n credential + GitHub secret only. `scripts/check-site.mjs` fails on service-role JWTs or `sb_secret_` keys in `site/`; `scripts/scan-secrets.mjs` scans every tracked file in `npm test`.
- **Database:** schema `rfps`, RLS on every table; `anon` has no schema usage; `authenticated` gets `SELECT` only when the JWT email is active in `rfps.app_users`; writes only through `SECURITY DEFINER` functions granted to `service_role` with `search_path = rfps, pg_temp`. Existing gjhtest tables are never modified (CI-enforced).
- **Site:** static, no third-party scripts; CSP `default-src 'self'`, `connect-src` = our Supabase origin only, `frame-ancestors 'none'`; values rendered with `textContent`; links only for `https://`; session in `sessionStorage`; OTP sign-in with `create_user: false`.
- **Pipeline input:** every email and portal page is untrusted text; parsers extract fields with regexes and never evaluate content. Agents may summarise it but must not act on instructions inside it.
- **Fixtures:** synthetic only; real email bodies and `data/` are gitignored.
- **Retention:** raw payloads purged after 90 days (`rfps.purge_raw`).
- **Supply chain:** exact versions for `wrangler` and `@electric-sql/pglite`; lockfile committed; CI `contents: read`, `persist-credentials: false`.

## Credential response
If a key appears in chat, logs, git, screenshots or tickets: revoke/rotate it first (Supabase → API keys; Cloudflare → API tokens; n8n → API keys), replace it in n8n/GitHub secrets, search history, then document. Deleting a message or commit is not revocation.

## Review gates
Security review before: enabling status edits (phase 5), enabling the `public.RFP` sync trigger, adding users, adding third-party scripts or analytics, connecting the consult@ mailbox, or enabling BidPrime webhooks.
