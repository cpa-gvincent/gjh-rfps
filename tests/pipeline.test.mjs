import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../lib/core.mjs';
import { SEED_LICENSE, SCENARIO } from './fixtures/synthetic.mjs';
const core = loadCore();
const NOW = '2026-12-01T18:00:00.000Z';
const clone = (x) => JSON.parse(JSON.stringify(x));
const res = core.runPipeline({ existing: { license: clone(SEED_LICENSE), project: [] }, messages: SCENARIO, now: NOW, reclassify: true, keepPast: true });
const L = res.rows.license, P = res.rows.project; const get = (rows, id) => rows.find((r) => r.UniqueID === id);
test('no errors / unrouted', () => { assert.equal(res.errors.length, 0); assert.equal(res.unrouted.length, 0); });
test('counts', () => { assert.equal(L.length, 6); assert.equal(P.length, 4); });
test('track split: v1 OpenAI row moved to Projects and deduped with its deal-reg email', () => {
  assert.equal(get(L, 'V1-OPENAI-ACME'), undefined);
  const r = P.filter((x) => /Acme Widgets/.test(x.Title)); assert.equal(r.length, 1); assert.equal(r[0].EngagementType, 'deal_registration');
});
test('Zoom DR lifecycle: RFP participant open with RFP due, denied -> Closed, past RFP due -> AUTO-CLOSED', () => {
  const a = get(L, 'ZOOM-DR-900001'); assert.equal(a.DueDate, '2027-01-04'); assert.notEqual(a.Status, 'Closed'); assert.equal(a.PartnerStatus, 'RFP Participant');
  assert.equal(get(L, 'ZOOM-DR-900002').Status, 'Closed');
  const c = get(L, 'ZOOM-DR-900003'); assert.equal(c.Status, 'Closed'); assert.match(c.Notes, /AUTO-CLOSED/);
  assert.equal(get(L, 'ZOOM-DR-900004').DueDate, '2026-12-18');
});
test('no open license row is past due', () => {
  const closed = core.trackCfg('license').closed_statuses.concat(['Submitted']);
  for (const r of L) if (r.DueDate && core.daysUntil(core.normDate(r.DueDate)) < 0) assert.ok(closed.includes(r.Status), r.UniqueID + ' ' + r.Status);
});
test('BidPrime lead with the same Sol# merges into the existing SAM row; new lead is added', () => {
  assert.equal(get(L, 'BP-7000001'), undefined); assert.ok(get(L, 'SAM-seed0001')); assert.ok(get(L, 'BP-7000002'));
});
test('Anthropic: declined services registration and proposal (proposal beats sandbox keyword)', () => {
  assert.equal(get(P, 'PRJ-ANTHROPIC-EXAMPLETRADINGPTYLTD').Stage, 'Declined');
  assert.equal(get(P, 'PRJ-ANTHROPIC-EXAMPLEHEALTH').EngagementType, 'proposal');
});
test('program signals capped', () => { for (const r of P.filter((x) => ['program_change', 'enablement'].includes(x.EngagementType))) assert.ok(r.FitScore <= 45, r.UniqueID); });
test('scores in range and Zoom DRs rank on top of licenses', () => {
  for (const r of [...L, ...P]) assert.ok(r.FitScore >= 0 && r.FitScore <= 100);
  const open = L.filter((r) => r.Status !== 'Closed').sort((a, b) => b.FitScore - a.FitScore); assert.match(open[0].UniqueID, /^ZOOM-DR-/);
});
test('re-running the same messages is idempotent', () => {
  const again = core.runPipeline({ existing: { license: clone(res.rows.license), project: clone(res.rows.project) }, messages: SCENARIO, now: NOW });
  assert.equal(again.rows.license.length, L.length); assert.equal(again.rows.project.length, P.length); assert.equal(again.created.license.length + again.created.project.length, 0);
});
test('alias dedupe: Sol# matches existing row', () => {
  const a = core.aliasKeys({ UniqueID: 'BIDSPEED-X', Notes: 'Sol#: DAS-1;' }), b = core.aliasKeys({ UniqueID: 'SAM-1', Notes: 'Sol#: das-1;' });
  assert.ok(a.some((k) => b.includes(k)));
});
