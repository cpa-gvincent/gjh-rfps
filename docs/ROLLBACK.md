# Rollback

| Component | Rollback |
|---|---|
| Site (Pages) | Cloudflare dashboard → Pages → gjh-rfps → Deployments → roll back to the previous deployment. Or detach the custom domain to take the site offline. |
| Access | Keep the Access application; it fails closed. |
| Database objects | Forward-only: write a new migration. Emergency removal of everything this repo created (does **not** touch any pre-existing table): `drop schema rfps cascade;` — human-approved only. Rows already copied into `public."RFP"` by the opt-in sync have `bid_no` equal to an rfps `unique_id` and can be identified before removal. |
| Data | Supabase backups (plan-dependent); the pipeline can always rebuild rows from Gmail + registry (`npm run run:reseed`) and re-ingest (idempotent upsert). |
| n8n | Deactivate the OPB workflow; PUT the JSON from `n8n/backups/<ts>/` back to `/api/v1/workflows/<id>`. Fall back to `OPB_STORE=json` / the Sheet nodes. |
| Store switch | Set `OPB_STORE=json` (local) — no code change. |
