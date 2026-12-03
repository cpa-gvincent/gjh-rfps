// lib/delta/state.mjs — run state for the daily delta: cursors, per-source runs, content hashes, documents.
// SupabaseState (rfps.source_cursors / source_runs / opportunity_hashes / register_document + Storage bucket rfp-docs) or LocalState (data/state/*.json).
import fs from 'node:fs';
import path from 'node:path';

export class LocalState {
  constructor(dir) { this.dir = dir; fs.mkdirSync(path.join(dir, 'docs'), { recursive: true }); }
  _f(n) { return path.join(this.dir, n); }
  _r(n, d) { const f = this._f(n); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d; }
  _w(n, v) { fs.writeFileSync(this._f(n), JSON.stringify(v, null, 1)); }
  async getCursors() { return this._r('cursors.json', {}); }
  async saveCursor(key, cursor, status, runId) { const c = this._r('cursors.json', {}); c[key] = { cursor, last_status: status, last_run_id: runId, updated_at: new Date().toISOString() }; this._w('cursors.json', c); }
  async loadHashes() { return this._r('hashes.json', { license: {}, project: {} }); }
  async saveHashes(list) { const h = this._r('hashes.json', { license: {}, project: {} }); for (const x of list) (h[x.track] ||= {})[x.unique_id] = { content_hash: x.content_hash, status: x.status }; this._w('hashes.json', h); }
  async startRun(runId) { const r = this._r('runs.json', []); r.push({ id: runId, workflow: 'github_daily_delta', status: 'running', started_at: new Date().toISOString() }); this._w('runs.json', r); }
  async finishRun(runId, status, counts) { const r = this._r('runs.json', []); const x = r.find((y) => y.id === runId); if (x) Object.assign(x, { status, counts, finished_at: new Date().toISOString() }); this._w('runs.json', r); }
  async recordSourceRun(row) { const r = this._r('source_runs.json', []); r.push(row); this._w('source_runs.json', r); }
  async registerDocument(doc) {
    const docs = this._r('documents.json', []);
    const dup = docs.find((d) => d.unique_id === doc.unique_id && (doc.sha256 ? d.sha256 === doc.sha256 : !d.sha256 && d.source_url === doc.source_url));
    if (dup) return { id: dup.id, version: dup.version, duplicate: true, storage_path: dup.storage_path };
    const version = 1 + Math.max(0, ...docs.filter((d) => d.unique_id === doc.unique_id && d.category === doc.category && d.filename === doc.filename).map((d) => d.version));
    const row = { ...doc, id: docs.length + 1, version, storage_path: doc.storage_path ? doc.storage_path.replace('{version}', String(version)) : null };
    docs.push(row); this._w('documents.json', docs); return { id: row.id, version, duplicate: false, storage_path: row.storage_path };
  }
  async getSourceHealth() { return this._r('site_health.json', {}); }
  async recordSourceHealth(runId, checks, changes) {
    const h = this._r('site_health.json', {});
    for (const c of checks) h[c.id] = { ...(h[c.id] || {}), health: c.health, final_url: c.final_url || (h[c.id] || {}).final_url, url: c.health === 'redirected' && c.final_url ? c.final_url : (h[c.id] || {}).url, fingerprint: c.fingerprint || (h[c.id] || {}).fingerprint, last_checked: c.checked_at };
    this._w('site_health.json', h);
    const log = this._r('site_changes.json', []); log.push(...changes.map((c) => ({ ...c, run_id: runId }))); this._w('site_changes.json', log);
  }
  async upload(p, bytes) { const f = path.join(this.dir, 'docs', p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); }
  describe() { return `LocalState(${this.dir})`; }
}

export class SupabaseState {
  constructor({ url, key, bucket = 'rfp-docs', fetchImpl = globalThis.fetch }) {
    if (!url || !key) throw new Error('SupabaseState needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY');
    Object.assign(this, { url: url.replace(/\/+$/, ''), key, bucket, fetch: fetchImpl });
  }
  async req(p, opts = {}) {
    const res = await this.fetch(this.url + p, { ...opts, headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Accept-Profile': 'rfps', 'Content-Profile': 'rfps', 'Content-Type': 'application/json', ...(opts.headers || {}) } });
    if (!res.ok) { const t = await res.text().catch(() => ''); throw new Error(`Supabase ${opts.method || 'GET'} ${p.split('?')[0]} -> ${res.status} ${t.slice(0, 200)}`); }
    const t = await res.text(); return t ? JSON.parse(t) : null;
  }
  async getCursors() { const rows = await this.req('/rest/v1/source_cursors?select=key,cursor'); return Object.fromEntries(rows.map((r) => [r.key, { cursor: r.cursor }])); }
  async saveCursor(key, cursor, status, runId) {
    const row = { key, cursor, last_status: status, last_run_id: runId, updated_at: new Date().toISOString() }; if (status === 'ok') row.last_ok_at = row.updated_at;
    await this.req('/rest/v1/source_cursors?on_conflict=key', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(row) });
  }
  async loadHashes() {
    const out = { license: {}, project: {} };
    for (let from = 0; ; from += 1000) {
      const rows = await this.req('/rest/v1/opportunity_hashes?select=track,unique_id,content_hash,status&order=unique_id', { headers: { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
      for (const r of rows) out[r.track][r.unique_id] = { content_hash: r.content_hash, status: r.status };
      if (rows.length < 1000) return out;
    }
  }
  async saveHashes(list, runId) {
    for (let i = 0; i < list.length; i += 500) await this.req('/rest/v1/opportunity_hashes?on_conflict=track,unique_id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(list.slice(i, i + 500).map((x) => ({ ...x, last_seen_at: new Date().toISOString(), last_run_id: runId }))) });
  }
  async startRun(runId) { await this.req('/rest/v1/runs', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: runId, workflow: 'github_daily_delta' }) }); }
  async finishRun(runId, status, counts) { await this.req(`/rest/v1/runs?id=eq.${runId}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ status, counts, finished_at: new Date().toISOString() }) }); }
  async recordSourceRun(row) { await this.req('/rest/v1/source_runs', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify(row) }); }
  async getSourceHealth() {
    const out = {};
    for (let from = 0; ; from += 1000) {
      const rows = await this.req('/rest/v1/sources?select=id,health,url,final_url,fingerprint&type=eq.scrape&order=id', { headers: { Range: `${from}-${from + 999}`, 'Range-Unit': 'items' } });
      for (const r of rows) out[r.id] = r; if (rows.length < 1000) return out;
    }
  }
  async recordSourceHealth(runId, checks, changes) {
    for (let i = 0; i < Math.max(1, checks.length); i += 200) await this.req('/rest/v1/rpc/record_source_health', { method: 'POST', body: JSON.stringify({ p_run_id: runId, p_checks: checks.slice(i, i + 200), p_changes: i === 0 ? changes : [] }) });
  }
  async registerDocument(doc, runId) { return this.req('/rest/v1/rpc/register_document', { method: 'POST', body: JSON.stringify({ p_doc: doc, p_run_id: runId || null }) }); }
  async upload(p, bytes, mime) {
    const res = await this.fetch(`${this.url}/storage/v1/object/${this.bucket}/${p.split('/').map(encodeURIComponent).join('/')}`,
      { method: 'POST', body: bytes, headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': mime || 'application/octet-stream', 'x-upsert': 'false' } });
    if (!res.ok && res.status !== 409) throw new Error('storage upload -> ' + res.status);
  }
  describe() { return `SupabaseState(${new URL(this.url).host}, bucket=${this.bucket})`; }
}
