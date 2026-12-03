import test from 'node:test';
import assert from 'node:assert/strict';
import { SupabaseStore, toDb, fromDb } from '../lib/sinks/supabase_store.mjs';
import { storeFromEnv } from '../lib/sinks/index.mjs';

function mockFetch(pages) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/rpc/ingest_batch')) return { ok: true, status: 200, json: async () => ({ rows: JSON.parse(opts.body).p_rows.length }) };
    const recs = pages.shift() || []; return { ok: true, status: 200, json: async () => recs };
  };
  return { fn, calls };
}
test('toDb: empty -> null, dates/numbers normalised, score clamped', () => {
  const r = toDb('license', { UniqueID: 'X-1', Title: 'T', DueDate: '2027-01-04', PostedDate: '', EstimatedValue: '$12,000.50', FitScore: '120', Status: 'New', ClickUpTaskID: '' });
  assert.equal(r.unique_id, 'X-1'); assert.equal(r.due_date, '2027-01-04'); assert.equal(r.posted_date, null);
  assert.equal(r.estimated_value, 12000.5); assert.equal(r.fit_score, 100); assert.equal(r.clickup_task_id, null);
});
test('fromDb round-trips sheet columns', () => {
  const back = fromDb('project', { unique_id: 'PRJ-1', title: 'P', partner_id: 'zoom', due_date: null, last_checked: '2026-12-01T10:00:00+00' });
  assert.equal(back.UniqueID, 'PRJ-1'); assert.equal(back.Partner, 'zoom'); assert.equal(back.DueDate, ''); assert.equal(back.LastChecked, '2026-12-01'); assert.equal(back.Track, 'project');
});
test('SupabaseStore: schema headers, service key only in headers, saveAll batches through rpc/ingest_batch', async () => {
  const { fn, calls } = mockFetch([]);
  const s = new SupabaseStore({ url: 'https://example.supabase.co/', key: 'test-key', fetchImpl: fn, batchSize: 2, runId: '00000000-0000-4000-8000-000000000002' });
  await s.saveAll('license', [{ UniqueID: 'A' }, { UniqueID: 'B' }, { UniqueID: 'C' }, { UniqueID: '' }]);
  assert.equal(calls.length, 2); assert.match(calls[0].url, /\/rest\/v1\/rpc\/ingest_batch$/);
  assert.equal(calls[0].opts.headers['Content-Profile'], 'rfps'); assert.equal(calls[0].opts.headers['Accept-Profile'], 'rfps');
  const body = JSON.parse(calls[0].opts.body); assert.equal(body.p_track, 'license'); assert.equal(body.p_rows.length, 2);
  assert.ok(!s.describe().includes('test-key'));
});
test('SupabaseStore: load pages with Range and maps rows; appendChanges groups by track', async () => {
  const page1 = Array.from({ length: 1000 }, (_, i) => ({ unique_id: 'L' + i, title: 't' })); const { fn, calls } = mockFetch([page1, [{ unique_id: 'L1000' }]]);
  const s = new SupabaseStore({ url: 'https://example.supabase.co', key: 'k', fetchImpl: fn });
  const rows = await s.load('license'); assert.equal(rows.length, 1001); assert.equal(calls[1].opts.headers.Range, '1000-1999');
  await s.appendChanges([{ Track: 'license', UniqueID: 'L1', Field: 'Status', OldValue: 'New', NewValue: 'Closed' }, { Track: 'project', UniqueID: 'P1', Field: 'Stage', OldValue: '', NewValue: 'PoC' }]);
  const rpc = calls.filter((c) => c.url.endsWith('/rpc/ingest_batch')).map((c) => JSON.parse(c.opts.body));
  assert.deepEqual(rpc.map((b) => b.p_track).sort(), ['license', 'project']); assert.equal(rpc[0].p_changes.length, 1);
});
test('OPB_STORE=supabase requires env credentials', () => {
  const old = { ...process.env }; process.env.OPB_STORE = 'supabase'; delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  try { assert.throws(() => storeFromEnv('/tmp'), /SUPABASE_URL/); } finally { process.env = old; }
});
