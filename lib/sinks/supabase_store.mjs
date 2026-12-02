// lib/sinks/supabase_store.mjs — OpportunityStore backed by Supabase (PostgREST), schema `rfps` (see supabase/migrations/0001_init.sql).
// Selected with OPB_STORE=supabase. Needs SUPABASE_URL + SUPABASE_SERVICE_KEY in the environment (service/secret key: n8n credential,
// GitHub secret or local untracked env only — never committed, never sent to a browser). All writes go through rpc/ingest_batch.
import crypto from 'node:crypto';

// sheet column (config/tracks/*.json) -> rfps column
export const COLUMN_MAP = {
  license: { UniqueID: 'unique_id', Title: 'title', Agency: 'agency', Source: 'source', SourceID: 'source_id', Link: 'link', PostedDate: 'posted_date',
    DueDate: 'due_date', EstimatedValue: 'estimated_value', NAICS_Keywords: 'naics_keywords', SetAside_LicenseType: 'setaside_license_type', Status: 'status',
    FitScore: 'fit_score', Partner: 'partner_id', PartnerRef: 'partner_ref', PartnerStatus: 'partner_status', Notes: 'notes', DriveLink: 'drive_link',
    ClickUpTaskID: 'clickup_task_id', LastChecked: 'last_checked' },
  project: { UniqueID: 'unique_id', Title: 'title', Customer: 'customer', Partner: 'partner_id', EngagementType: 'engagement_type', Stage: 'stage',
    Source: 'source', SourceID: 'source_id', Link: 'link', FirstSeen: 'first_seen_date', LastActivity: 'last_activity', NextStep: 'next_step', DueDate: 'due_date',
    EstimatedValue: 'estimated_value', FitScore: 'fit_score', Status: 'status', PartnerRef: 'partner_ref', Notes: 'notes', DriveLink: 'drive_link',
    ClickUpTaskID: 'clickup_task_id', LastChecked: 'last_checked' },
};
export const TABLE = { license: 'opportunities_license', project: 'projects' };
const DATE_COLS = new Set(['posted_date', 'due_date', 'first_seen_date', 'last_activity']);
const NUM_COLS = new Set(['estimated_value', 'fit_score']);

const isoDate = (v) => { const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})/); return m ? m[1] : null; };
const num = (v) => { if (v === '' || v == null) return null; const n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };

export function toDb(track, row) {
  const out = {};
  for (const [k, col] of Object.entries(COLUMN_MAP[track])) {
    let v = row[k];
    if (DATE_COLS.has(col)) v = isoDate(v);
    else if (col === 'fit_score') { v = num(v); v = v == null ? null : Math.max(0, Math.min(100, Math.round(v))); }
    else if (NUM_COLS.has(col)) v = num(v);
    else if (col === 'last_checked') v = v ? String(v) : null;
    else v = v === '' || v == null ? null : String(v);
    out[col] = v;
  }
  return out;
}
export function fromDb(track, rec) {
  const row = { Track: track };
  for (const [k, col] of Object.entries(COLUMN_MAP[track])) {
    let v = rec[col];
    if (v == null) v = '';
    else if (col === 'last_checked') v = String(v).slice(0, 10);
    row[k] = v;
  }
  return row;
}
export function changeToDb(c) {
  return { track: c.Track || null, unique_id: c.UniqueID, field: c.Field, old_value: c.OldValue == null ? null : String(c.OldValue),
    new_value: c.NewValue == null ? null : String(c.NewValue), source: c.Source || null, changed_at: c.Timestamp || null };
}

export class SupabaseStore {
  constructor({ url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_KEY, schema = process.env.SUPABASE_SCHEMA || 'rfps', fetchImpl = globalThis.fetch, runId = crypto.randomUUID(), batchSize = 500 } = {}) {
    if (!url || !key) throw new Error('SupabaseStore needs SUPABASE_URL and SUPABASE_SERVICE_KEY (environment only; never commit)');
    Object.assign(this, { url: url.replace(/\/+$/, ''), key, schema, fetch: fetchImpl, runId, batchSize });
  }
  headers(extra = {}) {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Accept-Profile': this.schema, 'Content-Profile': this.schema, 'Content-Type': 'application/json', ...extra };
  }
  async req(path, opts = {}) {
    const res = await this.fetch(this.url + path, { ...opts, headers: this.headers(opts.headers) });
    if (!res.ok) { const body = await res.text().catch(() => ''); throw new Error(`Supabase ${opts.method || 'GET'} ${path.split('?')[0]} -> ${res.status} ${body.slice(0, 300)}`); }
    return res.status === 204 ? null : res.json();
  }
  async load(track) {
    const rows = []; const page = 1000;
    for (let from = 0; ; from += page) {
      const recs = await this.req(`/rest/v1/${TABLE[track]}?select=*&order=unique_id`, { headers: { Range: `${from}-${from + page - 1}`, 'Range-Unit': 'items' } });
      rows.push(...recs.map((r) => fromDb(track, r)));
      if (recs.length < page) break;
    }
    return rows;
  }
  async ingest(track, rows, changes = [], scores = []) {
    return this.req('/rest/v1/rpc/ingest_batch', { method: 'POST', body: JSON.stringify({ p_run_id: this.runId, p_track: track, p_rows: rows, p_changes: changes, p_scores: scores }) });
  }
  async saveAll(track, rows) {   // upsert by unique_id (rows not in the batch are left as-is; the pipeline never deletes)
    const db = rows.map((r) => toDb(track, r)).filter((r) => r.unique_id);
    const out = [];
    for (let i = 0; i < db.length; i += this.batchSize) out.push(await this.ingest(track, db.slice(i, i + this.batchSize)));
    return out;
  }
  async appendChanges(changes) {
    const byTrack = {};
    for (const c of changes || []) (byTrack[c.Track || 'license'] ||= []).push(changeToDb(c));
    for (const [track, list] of Object.entries(byTrack)) for (let i = 0; i < list.length; i += this.batchSize) await this.ingest(track, [], list.slice(i, i + this.batchSize));
  }
  describe() { return `SupabaseStore(${new URL(this.url).host}, schema=${this.schema}, run=${this.runId})`; }
}
