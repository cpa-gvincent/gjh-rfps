// Applies supabase/migrations/*.sql to an in-process Postgres (PGlite) with a Supabase shim and checks schema, RLS and ingest_batch.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ROOT } from '../lib/registry.mjs';
import { loadCore } from '../lib/core.mjs';
import { toDb, changeToDb } from '../lib/sinks/supabase_store.mjs';
import { SEED_LICENSE, SCENARIO } from './fixtures/synthetic.mjs';

const MIG = path.join(ROOT, 'supabase/migrations');
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const sqlOf = (f) => fs.readFileSync(path.join(MIG, f), 'utf8');

test('migrations are additive only and never touch existing gjhtest public tables', () => {
  for (const f of files) {
    const s = sqlOf(f).replace(/--.*$/gm, '').toLowerCase();
    assert.ok(!/\bdrop\s+(table|schema|type|view|function)\b/.test(s), f + ': drop');
    assert.ok(!/\btruncate\b/.test(s), f + ': truncate');
    assert.ok(!/\balter\s+table\s+(public\.|"?rfp"?\b|customers|prices|products|profiles|subscriptions|users)/.test(s), f + ': alter existing');
    assert.ok(!/\bdelete\s+from\s+public\./.test(s), f + ': deletes from public');
    for (const m of s.matchAll(/\b(?:insert\s+into|update)\s+public\.("?[a-z_]+"?)/g)) assert.equal(m[1], '"rfp"', f + ': only public."RFP" may receive pipeline rows (opt-in sync)');
    assert.ok(!/\bschema\s+public\b/.test(s), f + ': schema-wide grant/revoke on public');
  }
});

const db = new PGlite();
const asRole = async (role, claims, fn) => {
  await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims || {}).replace(/'/g, "''")}', false);`);
  try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
};
const core = loadCore();
const res = core.runPipeline({ existing: { license: JSON.parse(JSON.stringify(SEED_LICENSE)), project: [] }, messages: SCENARIO, now: '2026-12-01T18:00:00.000Z', reclassify: true, keepPast: true });
const licRows = res.rows.license.map((r) => toDb('license', core.toSheetRow(r)));
const prjRows = res.rows.project.map((r) => toDb('project', core.toSheetRow(r)));

test('migration applies cleanly on top of existing tables', async () => {
  await db.exec(fs.readFileSync(path.join(ROOT, 'tests/supabase_shim.sql'), 'utf8'));
  for (const f of files) await db.exec(sqlOf(f));
  const t = await db.query(`select table_name from information_schema.tables where table_schema = 'rfps' order by 1`);
  for (const n of ['app_users', 'change_log', 'opportunities_license', 'partner_signals', 'partners', 'projects', 'runs', 'scores', 'sources']) assert.ok(t.rows.some((r) => r.table_name === n), n);
  assert.equal((await db.query(`select title from public."RFP" where bid_no = 'legacy-1'`)).rows[0].title, 'existing row');
});

test('ingest_batch upserts on unique_id (service role) and is idempotent', async () => {
  const run = '00000000-0000-4000-8000-000000000001';
  const call = (track, rows, changes = []) => asRole('service_role', {}, () => db.query(`select rfps.ingest_batch($1::uuid, $2::rfps.track_kind, $3::jsonb, $4::jsonb) as r`, [run, track, JSON.stringify(rows), JSON.stringify(changes)]));
  const a = (await call('license', licRows, res.changes.filter((c) => c.Track !== 'project').map(changeToDb))).rows[0].r;
  assert.equal(a.rows, licRows.length);
  await call('project', prjRows);
  await call('license', licRows);   // second time: same row count, no duplicates
  assert.equal((await db.query(`select count(*)::int n from rfps.opportunities_license`)).rows[0].n, licRows.length);
  assert.equal((await db.query(`select count(*)::int n from rfps.projects`)).rows[0].n, prjRows.length);
  const z = (await db.query(`select status::text, due_date::text from rfps.opportunities_license where unique_id = 'ZOOM-DR-900001'`)).rows[0];
  assert.equal(z.due_date, '2027-01-04');
});

test('human-owned fields win over the pipeline (status_locked, clickup_task_id)', async () => {
  await db.exec(`update rfps.opportunities_license set status = 'Pursuing', status_locked = true, clickup_task_id = 'CU-1' where unique_id = 'ZOOM-DR-900001'`);
  await asRole('service_role', {}, () => db.query(`select rfps.ingest_batch(null, 'license', $1::jsonb)`, [JSON.stringify(licRows.filter((r) => r.unique_id === 'ZOOM-DR-900001'))]));
  const z = (await db.query(`select status::text, clickup_task_id from rfps.opportunities_license where unique_id = 'ZOOM-DR-900001'`)).rows[0];
  assert.equal(z.status, 'Pursuing'); assert.equal(z.clickup_task_id, 'CU-1');
});

test('RLS: anon blocked, non-allowlisted user sees nothing, allowlisted user reads, nobody but service role writes', async () => {
  await assert.rejects(asRole('anon', {}, () => db.query(`select * from rfps.opportunities_license`)));
  const stranger = await asRole('authenticated', { email: 'someone@example.test' }, () => db.query(`select count(*)::int n from rfps.opportunities_license`));
  assert.equal(stranger.rows[0].n, 0);
  const george = await asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select count(*)::int n from rfps.v_licenses_open`));
  assert.ok(george.rows[0].n > 0);
  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`update rfps.opportunities_license set notes = 'x'`)));
  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select rfps.ingest_batch(null, 'license', '[]'::jsonb)`)));
});

test('public."RFP" compatibility: view shape + opt-in sync inserts/updates only pipeline rows, keeps others', async () => {
  const cols = (await db.query(`select column_name from information_schema.columns where table_schema='rfps' and table_name='v_rfp_compat' order by ordinal_position`)).rows.map((r) => r.column_name);
  assert.deepEqual(cols, ['id', 'title', 'description', 'link', 'type', 'from', 'duedate', 'industry', 'bid_no']);
  const r1 = (await asRole('service_role', {}, () => db.query(`select rfps.sync_public_rfp() r`))).rows[0].r;
  assert.ok(r1.inserted > 0);
  const r2 = (await asRole('service_role', {}, () => db.query(`select rfps.sync_public_rfp() r`))).rows[0].r;
  assert.equal(r2.inserted, 0); assert.equal(r2.updated, 0);
  assert.equal((await db.query(`select title from public."RFP" where bid_no = 'legacy-1'`)).rows[0].title, 'existing row');
  assert.equal((await db.query(`select duedate::text d from public."RFP" where bid_no = 'ZOOM-DR-900001'`)).rows[0].d, '2027-01-04');
  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select rfps.sync_public_rfp()`)));
});

test('0003: register_document dedupes by sha256, versions changed content, validates the opportunity ref', async () => {
  const sha = (c) => c.repeat(64);
  const reg = (doc) => asRole('service_role', {}, () => db.query(`select rfps.register_document($1::jsonb) r`, [JSON.stringify(doc)])).then((x) => x.rows[0].r);
  const d = { track: 'license', unique_id: 'ZOOM-DR-900001', category: 'pricing', filename: 'Price.xlsx', sha256: sha('a'), storage_path: 'license/pricing/ZOOM-DR-900001/v{version}/Price.xlsx' };
  const a = await reg(d); assert.equal(a.version, 1); assert.equal(a.duplicate, false); assert.equal(a.storage_path, 'license/pricing/ZOOM-DR-900001/v1/Price.xlsx');
  assert.equal((await reg(d)).duplicate, true);
  const b = await reg({ ...d, sha256: sha('b') }); assert.equal(b.version, 2); assert.equal(b.storage_path, 'license/pricing/ZOOM-DR-900001/v2/Price.xlsx');
  const l = await reg({ track: 'license', unique_id: 'ZOOM-DR-900001', category: 'amendment', filename: 'Addendum.pdf', storage_provider: 'external_link', source_url: 'https://x.test/a.pdf' });
  assert.equal(l.duplicate, false); assert.equal((await reg({ track: 'license', unique_id: 'ZOOM-DR-900001', category: 'amendment', filename: 'Addendum.pdf', storage_provider: 'external_link', source_url: 'https://x.test/a.pdf' })).duplicate, true);
  await assert.rejects(reg({ ...d, unique_id: 'NOPE-1', sha256: sha('c') }), /unknown license opportunity/);
  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select rfps.register_document('{}'::jsonb)`)));
});

test('0003: details merge by category; RLS allowlist on documents/details; storage bucket private', async () => {
  const up = (data) => asRole('service_role', {}, () => db.query(`select rfps.upsert_details('license', 'ZOOM-DR-900001', 'contacts', $1::jsonb, 'test')`, [JSON.stringify(data)]));
  await up({ buyer: 'Sample Buyer' }); await up({ email: 'buyer@example.test' });
  const det = (await db.query(`select data from rfps.opportunity_details where unique_id = 'ZOOM-DR-900001' and category = 'contacts'`)).rows[0].data;
  assert.deepEqual(det, { buyer: 'Sample Buyer', email: 'buyer@example.test' });
  const g = await asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select count(*)::int n from rfps.documents`));
  assert.equal(g.rows[0].n, 3);
  const s = await asRole('authenticated', { email: 'someone@example.test' }, () => db.query(`select count(*)::int n from rfps.documents`));
  assert.equal(s.rows[0].n, 0);
  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`insert into rfps.documents (track, unique_id, filename) values ('license', 'ZOOM-DR-900001', 'x')`)));
  await assert.rejects(asRole('anon', {}, () => db.query(`select * from rfps.source_cursors`)));
  assert.equal((await db.query(`select public from storage.buckets where id = 'rfp-docs'`)).rows[0].public, false);
});

test('0003: v_pipeline_6mo windows, buckets and ranks; reads only for allowlisted users', async () => {
  const soon = new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10);
  const far = new Date(Date.now() + 400 * 86400000).toISOString().slice(0, 10);
  await asRole('service_role', {}, () => db.query(`select rfps.ingest_batch(null, 'license', $1::jsonb)`, [JSON.stringify([
    { unique_id: 'PIPE-SOON', title: 'soon', due_date: soon, status: 'New', fit_score: 50 }, { unique_id: 'PIPE-FAR', title: 'far', due_date: far, status: 'New', fit_score: 99 }])]));
  const v = await asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select unique_id, month_bucket, urgency_bonus, priority, next_action from rfps.v_pipeline_6mo`));
  const s = v.rows.find((r) => r.unique_id === 'PIPE-SOON');
  assert.equal(s.urgency_bonus, 15); assert.equal(s.priority, 65); assert.equal(s.month_bucket, soon.slice(0, 7)); assert.match(s.next_action, /go\/no-go/);
  assert.ok(!v.rows.some((r) => r.unique_id === 'PIPE-FAR'));
  const x = await asRole('authenticated', { email: 'someone@example.test' }, () => db.query(`select count(*)::int n from rfps.v_pipeline_6mo`));
  assert.equal(x.rows[0].n, 0);
});

test('0004: upsert_sites is idempotent, never inserts broken sites, enforces credential_ref names; record_source_health logs URL/status changes', async () => {
  const site = (o) => ({ id: 'site_a_test', name: 'A bids', url: 'https://a.test/bids', platform: null, owner: 'A', state: 'CA', level: 'Municipal', access: 'public', registration_required: false, credential_ref: null,
    enabled: true, health: 'working', health_reason: 'HTTP 200', http_status: 200, final_url: 'https://a.test/bids', checked_at: '2026-12-02T12:00:00Z', fingerprint: 'f1', terms_automation: 'unknown', config: { id: 'site_a_test' }, ...o });
  const up = (rows) => asRole('service_role', {}, () => db.query(`select rfps.upsert_sites($1::jsonb) r`, [JSON.stringify(rows)])).then((x) => x.rows[0].r);
  assert.deepEqual(await up([site({}), site({ id: 'site_b_test', health: 'broken', enabled: false }), site({ id: 'site_c_test', access: 'login_required', registration_required: true, credential_ref: 'vault:gjh-portals', health: 'needs_browser_check', enabled: false })]), { inserted: 2, updated: 0 });
  assert.deepEqual(await up([site({})]), { inserted: 0, updated: 1 });
  assert.equal((await db.query(`select count(*)::int n from rfps.sources where id like 'site\\_%'`)).rows[0].n, 2);   // broken never inserted
  assert.equal((await db.query(`select credential_ref from rfps.sources where id = 'site_c_test'`)).rows[0].credential_ref, 'vault:gjh-portals');
  await assert.rejects(up([site({ id: 'site_d_test', credential_ref: 'hunter2-password' })]));
  await assert.rejects(up([site({ health: 'weird' })]));
  const rec = (checks, changes) => asRole('service_role', {}, () => db.query(`select rfps.record_source_health('00000000-0000-4000-8000-0000000000b1'::uuid, $1::jsonb, $2::jsonb) r`, [JSON.stringify(checks), JSON.stringify(changes)])).then((x) => x.rows[0].r);
  const r = await rec([{ id: 'site_a_test', health: 'redirected', reason: 'moved', http_status: 200, final_url: 'https://a.test/purchasing', checked_at: '2026-12-03T12:00:00Z', fingerprint: 'f2' }],
    [{ id: 'site_a_test', field: 'source.health', old_value: 'working', new_value: 'redirected' }, { id: 'site_a_test', field: 'source.url', old_value: 'https://a.test/bids', new_value: 'https://a.test/purchasing' }]);
  assert.deepEqual(r, { checked: 1, changes: 2 });
  const s = (await db.query(`select url, health, fingerprint, fingerprint_changed_at is not null fc, health_changed_at is not null hc from rfps.sources where id = 'site_a_test'`)).rows[0];
  assert.deepEqual(s, { url: 'https://a.test/purchasing', health: 'redirected', fingerprint: 'f2', fc: true, hc: true });
  assert.equal((await db.query(`select count(*)::int n from rfps.change_log where unique_id = 'SRC:site_a_test'`)).rows[0].n, 2);
  await rec([{ id: 'site_a_test', health: 'broken', reason: 'HTTP 404', http_status: 404 }], []); await rec([{ id: 'site_a_test', health: 'broken', reason: 'HTTP 404', http_status: 404 }], []);
  assert.equal((await db.query(`select consecutive_failures n from rfps.sources where id = 'site_a_test'`)).rows[0].n, 2);
  assert.equal((await db.query(`select fingerprint from rfps.sources where id = 'site_a_test'`)).rows[0].fingerprint, 'f2');   // kept when a check has none
  const g = await asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select count(*)::int n from rfps.v_source_health`)); assert.equal(g.rows[0].n, 2);
  const siteCols = await asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select name, platform, state, health, last_checked, registration_required, registration_url, url, final_url, credential_ref, enabled from rfps.sources`));
  assert.ok(siteCols.rows.length >= 2, 'allowlisted users can select the Sources-view columns from rfps.sources (0005 not required)');
  const strangerSrc = await asRole('authenticated', { email: 'someone@example.test' }, () => db.query(`select count(*)::int n from rfps.sources`));
  assert.equal(strangerSrc.rows[0].n, 0);

  await assert.rejects(asRole('authenticated', { email: 'george@gjh-inc.com' }, () => db.query(`select rfps.upsert_sites('[]'::jsonb)`)));
});
