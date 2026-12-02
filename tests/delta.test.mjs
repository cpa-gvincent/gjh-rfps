import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRegistry } from '../lib/registry.mjs';
import { loadCore } from '../lib/core.mjs';
import { JsonFileStore } from '../lib/sinks/index.mjs';
import { LocalState } from '../lib/delta/state.mjs';
import { runDelta, summaryMarkdown } from '../lib/delta/run.mjs';
import { planFor, RUNNERS } from '../lib/runners/index.mjs';
import { gmailToMsg, gmailQuery } from '../lib/runners/gmail.mjs';
import { PORTAL } from './fixtures/synthetic.mjs';

const R = loadRegistry(); const core = loadCore(R);
const row = (o) => ({ Track: 'license', UniqueID: 'L1', Title: 'A', DueDate: '2027-01-10', Status: 'New', FitScore: 50, LastChecked: '2026-12-01', ...o });

test('computeDelta: new / changed / closed / reopened / unchanged; volatile fields ignored', () => {
  const base = core.computeDelta({}, { license: [row(), row({ UniqueID: 'L2' }), row({ UniqueID: 'L3', Status: 'Closed' })] });
  assert.equal(base.counts.new, 3);
  const prev = { license: {}, project: {} }; for (const h of base.hashes) prev[h.track][h.unique_id] = h;
  const d = core.computeDelta(prev, { license: [row({ FitScore: 99, LastChecked: '2026-12-02' }), row({ UniqueID: 'L2', Status: 'Closed' }), row({ UniqueID: 'L3', Status: 'New' }), row({ UniqueID: 'L4' })] });
  assert.deepEqual({ ...d.counts }, { new: 1, changed: 0, closed: 1, reopened: 1, unchanged: 1 });
  const d2 = core.computeDelta(prev, { license: [row({ DueDate: '2027-01-11' })] });
  assert.equal(d2.counts.changed, 1);
  assert.equal(core.contentHash(row()), core.contentHash(row({ FitScore: 1 })));
  assert.notEqual(core.contentHash(row()), core.contentHash(row({ Title: 'B' })));
});

test('runner plans: browser refuses without allowed terms; BidPrime is email/export not browser; mailboxes need their secrets', () => {
  const bp = R.sources.find((s) => s.id === 'bidprime');
  assert.equal(bp.fetch.mode, 'email'); assert.equal(bp.terms.automation, 'alerts_only'); assert.ok(!bp.fetch.fallback_modes.includes('browser'));
  assert.equal(RUNNERS.browser.plan({ id: 'x', terms: { automation: 'unknown' } }).allowed, false);
  assert.equal(RUNNERS.browser.plan({ id: 'x', terms: { automation: 'allowed' } }).allowed, false);   // stub
  const consult = R.mailboxes.find((m) => m.id === 'consult');
  assert.match(planFor(consult, 'mailbox', { env: {} }).reason, /GMAIL_REFRESH_TOKEN_CONSULT/);
  assert.equal(planFor(consult, 'mailbox', { env: { GMAIL_CLIENT_ID: 'i', GMAIL_CLIENT_SECRET: 's', GMAIL_REFRESH_TOKEN_CONSULT: 'r' } }).allowed, true);
  const sam = R.sources.find((s) => s.id === 'sam_gov');
  assert.equal(planFor(sam, 'source', { env: {} }).allowed, false);
  assert.equal(planFor(sam, 'source', { env: { SAM_API_KEY: 'k' }, cursor: {}, today: '2026-12-01' }).allowed, true);
  assert.match(planFor(sam, 'source', { env: { SAM_API_KEY: 'k' }, cursor: { calls_date: '2026-12-01', calls_today: 1 }, today: '2026-12-01' }).reason, /budget/);
  assert.equal(planFor(sam, 'source', { env: { SAM_API_KEY: 'k' }, cursor: { calls_date: '2026-11-30', calls_today: 1 }, today: '2026-12-01' }).allowed, true);
});

test('gmail adapter: payload -> message shape; query from fed sources + after: cursor', () => {
  const enc = (s) => Buffer.from(s).toString('base64url');
  const m = gmailToMsg({ id: 'g1', threadId: 't1', payload: { headers: [{ name: 'From', value: 'a@b.test' }, { name: 'Subject', value: 'S' }], parts: [
    { mimeType: 'text/plain', body: { data: enc('hello') } }, { mimeType: 'application/pdf', filename: 'RFP.pdf', body: { attachmentId: 'att1', size: 5 } }] } });
  assert.equal(m.text, 'hello'); assert.equal(m.attachments[0].filename, 'RFP.pdf'); assert.equal(m.url, 'https://mail.google.com/mail/u/0/#all/g1');
  const q = gmailQuery(R.mailboxes.find((x) => x.id === 'consult'), 1700000000, R);
  assert.match(q, /bidprime\.com/); assert.match(q, /after:1700000000$/);
});

function fakeFetch(handlers, calls) {
  return async (url, opts = {}) => {
    calls.push(String(url).replace(/api_key=[^&]+/, 'api_key=***'));
    for (const [re, fn] of handlers) if (re.test(url)) { const body = await fn(url, opts); return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) }; }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
  };
}
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delta-'));
  return { dir, store: new JsonFileStore(path.join(dir, 'store')), state: new LocalState(path.join(dir, 'state')) };
}
const env = { GMAIL_CLIENT_ID: 'id', GMAIL_CLIENT_SECRET: 'sec', GMAIL_REFRESH_TOKEN_GEORGE: 'rt', SAM_API_KEY: 'k' };
const [pbMsg, pbUid] = PORTAL.planetbids;
const enc = (s) => Buffer.from(s).toString('base64url');
const gmailMsg = { id: 'gm1', threadId: 'gm1', internalDate: '1764600000000', payload: { headers: [{ name: 'From', value: pbMsg.from }, { name: 'Subject', value: pbMsg.subject }, { name: 'Date', value: pbMsg.date }],
  parts: [{ mimeType: 'text/plain', body: { data: enc(pbMsg.text) } }, { mimeType: 'application/pdf', filename: 'Addendum 1.pdf', body: { attachmentId: 'a1', size: 7 } }] } };
const samBody = { totalRecords: 1, limit: 1000, opportunitiesData: [{ noticeId: 'n900', title: 'Sample collaboration software licenses', type: 'Solicitation', naicsCode: R.tracks.license.eligibility.naics_primary[0],
  fullParentPathName: 'SAMPLE.AGENCY', postedDate: '2026-11-30', responseDeadLine: '2027-01-20T17:00:00-05:00', solicitationNumber: 'SMPL-1' }] };
const handlers = [
  [/oauth2\.googleapis\.com\/token/, () => ({ access_token: 'at' })],
  [/messages\?maxResults/, () => ({ messages: [{ id: 'gm1' }] })],
  [/messages\/gm1\/attachments\/a1/, () => ({ data: enc('PDFDATA') })],
  [/messages\/gm1\?format=full/, () => gmailMsg],
  [/api\.sam\.gov/, () => samBody],
];
const only = ['mailbox:george', 'source:sam_gov'];

test('runDelta: fetch since cursor -> delta -> ingest -> documents -> cursors; second run is a no-op; SAM budget respected', async () => {
  const { store, state } = setup(); const calls = [];
  const now = new Date('2026-12-01T12:00:00Z');
  const s1 = await runDelta({ registry: R, core, store, state, env, fetchImpl: fakeFetch(handlers, calls), now, only });
  assert.equal(s1.status, 'ok'); assert.equal(s1.counts.new, 2, JSON.stringify(s1.counts));
  const lic = await store.load('license');
  assert.ok(lic.some((r) => r.UniqueID === pbUid)); assert.ok(lic.some((r) => r.UniqueID === 'SAM-n900'));
  assert.equal(s1.documents.uploaded, 1);
  const docs = JSON.parse(fs.readFileSync(path.join(state.dir, 'documents.json'), 'utf8'));
  assert.equal(docs[0].category, 'amendment'); assert.equal(docs[0].storage_path, `license/amendment/${pbUid}/v1/Addendum_1.pdf`); assert.match(docs[0].sha256, /^[0-9a-f]{64}$/);
  assert.equal(fs.readFileSync(path.join(state.dir, 'docs', docs[0].storage_path), 'utf8'), 'PDFDATA');
  const cur = await state.getCursors();
  assert.equal(cur['source:sam_gov'].cursor.calls_today, 1); assert.ok(cur['mailbox:george'].cursor.since_epoch > 0);
  assert.ok(calls.every((u) => !u.includes('api_key=k')));
  assert.match(summaryMarkdown(s1), /\| 2 \| 0 \| 0 \|/);
  // same day again: SAM skipped (budget 1/day), same mail -> nothing new, doc duplicate
  const s2 = await runDelta({ registry: R, core, store, state, env, fetchImpl: fakeFetch(handlers, calls), now: new Date('2026-12-01T18:00:00Z'), only });
  assert.equal(s2.counts.new, 0); assert.equal(s2.counts.changed, 0);
  assert.match(s2.targets.find((t) => t.key === 'source:sam_gov').reason, /budget/);
  assert.equal(s2.documents.duplicate, 1); assert.equal(s2.documents.uploaded, 0);
  assert.equal(calls.filter((u) => u.includes('api.sam.gov')).length, 1);
  // gmail query used the stored cursor
  assert.ok(calls.some((u) => decodeURIComponent(u).includes('after:' + cur['mailbox:george'].cursor.since_epoch)));
});

test('runDelta --dry-run writes nothing and spends no SAM budget', async () => {
  const { store, state, dir } = setup(); const calls = [];
  const s = await runDelta({ registry: R, core, store, state, env, fetchImpl: fakeFetch(handlers, calls), now: new Date('2026-12-01T12:00:00Z'), only, dryRun: true });
  assert.equal(s.counts.new, 1); assert.equal(await store.load('license'), null);
  assert.ok(!calls.some((u) => u.includes('api.sam.gov')));
  assert.deepEqual(await state.getCursors(), {}); assert.ok(!fs.existsSync(path.join(dir, 'state', 'documents.json')));
});

test('runDelta: first run against an existing store reports only real changes (baseline); failures are recorded per source', async () => {
  const { store, state } = setup();
  await store.saveAll('license', [core.toSheetRow({ ...row({ UniqueID: 'OLD-1' }) })]); await store.saveAll('project', []);
  const bad = [[/oauth2/, () => { throw new Error('boom'); }]];
  const ff = async (url) => { if (/oauth2/.test(url)) return { ok: false, status: 401, json: async () => ({}), text: async () => '' }; return { ok: false, status: 500, text: async () => '' }; };
  const s = await runDelta({ registry: R, core, store, state, env: { ...env, SAM_API_KEY: '' }, fetchImpl: ff, now: new Date('2026-12-01T12:00:00Z'), only });
  assert.equal(s.counts.new, 0); assert.equal(s.counts.baseline, true);
  assert.equal(s.status, 'failed'); assert.match(s.errors[0], /mailbox:george: gmail token refresh failed: HTTP 401/);
  assert.equal((await state.getCursors())['mailbox:george'].last_status, 'failed');
  void bad;
});
