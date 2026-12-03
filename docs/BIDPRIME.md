# BidPrime intake

- **Account:** consult@gjh-inc.com (George signs in himself; no password stored anywhere).
- **Phase 4a (implemented):** saved-search / keyword email alerts → `sources/bidprime.json` → `PARSERS.bidprime_alert` → Licenses track.
- **Phase 4b (optional):** Integrations Module (API, webhooks, MCP, Zapier) is a paid add-on available by application on "Bidding + Intel" and above; webhook → n8n Webhook node → `rfps.ingest_batch`.

## George's setup
1. In BidPrime (consult@): create saved searches/keyword alerts (e.g. software licenses, SaaS subscriptions, Zoom / UCaaS / contact center, Microsoft, Adobe, Omnissa, data platforms) and confirm the alert recipient.
2. Make the alerts reachable by n8n — either:
   - **(a)** add consult@gjh-inc.com as a second Gmail OAuth credential in n8n (Portal Email Intake reads both mailboxes), or
   - **(b)** in consult@ create a filter: from `@bidprime.com` → forward to george@gjh-inc.com.
3. Forward one real alert so the parser can be confirmed; then the `PROVISIONAL` note can be removed.

## Matching and parsing
- Senders: alerts@, noreply@, no-reply@, notifications@, trial@ `bidprime.com`, `@bidprime.com`, and `consult@gjh-inc.com` (forwards). `subject_re` requires alert wording; `subject_exclude_re` drops overview/promo/invite/invoice mail.
- Parser order: labelled lead blocks (`Title/Agency/State/Solicitation Number/Due Date/Bid ID`) → BidPrime lead links → `BP-EML-<msgId>` review pointer.
- UID `BP-<bid id>`; `Sol#` in Notes lets the same bid seen via SAM.gov or a portal merge into one row.
- History: the mailbox shows only an April 2025 trial (`trial@bidprime.com`, "New leads from BidPrime: …"); no paid alerts have been seen yet.

## Terms
BidPrime data is for GJH's internal use only: no resale, redistribution or bulk extraction; no scraping of the logged-in UI.
