import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../lib/core.mjs';
import { PORTAL, BIDPRIME } from './fixtures/synthetic.mjs';
const core = loadCore();
const parse = (j) => { const m = core.toMsgCtx(j); const r = core.routeMessage(m, {}); return { route: r, recs: r.source ? (core.PARSERS[r.source.parser] || core.PARSERS.generic)(m, r.source) : [] }; };
for (const [k, [m, uid]] of Object.entries(PORTAL)) test(`portal parser: ${k}`, () => {
  const { route, recs } = parse(m); assert.ok(route.source, 'routed: ' + route.reason); assert.ok(recs.length >= 1, 'parsed');
  if (uid) assert.equal(recs[0].UniqueID, uid);
});
test('portal dates and multi-record digests', () => {
  assert.equal(parse(PORTAL.mfmp[0]).recs[0].DueDate, '2026-12-21');
  assert.equal(parse(PORTAL.planetbids[0]).recs[0].DueDate, '2026-12-30');
  assert.equal(parse(PORTAL.bidspeed[0]).recs.length, 2);
});
test('filter drops non-license portal items (aquatic center)', () => {
  const r = parse(PORTAL.bonfire[0]).recs[0]; const n = core.normalize({ ...r, Track: 'license', SourceID: 'bonfire' });
  assert.equal(core.filterRow(n).keep, false);
});
test('BidPrime: labelled alert -> one row per lead with BP-<id>, Sol# kept for alias merge', () => {
  const { route, recs } = parse(BIDPRIME.labelled); assert.equal(route.source.id, 'bidprime');
  assert.deepEqual(Array.from(recs, (r) => r.UniqueID), ['BP-7000001', 'BP-7000002']);
  assert.equal(recs[0].DueDate, '2026-12-20'); assert.equal(recs[0].Agency, 'Department of Sample Services'); assert.match(recs[0].Notes, /Sol#:ABC-27-001/);
});
test('BidPrime: copy forwarded from consult@ routes to bidprime, not the generic internal source', () => {
  const { route, recs } = parse(BIDPRIME.forwarded); assert.equal(route.source.id, 'bidprime'); assert.equal(recs[0].UniqueID, 'BP-7000003');
});
test('BidPrime: unknown format still yields a review pointer; sales mail ignored', () => {
  assert.equal(parse(BIDPRIME.unknownFormat).recs[0].UniqueID, 'BP-EML-syn-bp3');
  assert.equal(parse(BIDPRIME.sales).route.source, null);
});
