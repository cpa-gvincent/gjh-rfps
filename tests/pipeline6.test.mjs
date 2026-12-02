import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../lib/core.mjs';
const core = loadCore();
const rows = {
  license: [
    { UniqueID: 'L-SOON', Title: 'Due in 10 days', DueDate: '2026-12-11', Status: 'New', FitScore: 60, Link: 'https://x.test/1' },
    { UniqueID: 'ZOOM-DR-900777', Title: 'DR', DueDate: '2027-02-10', Status: 'New', FitScore: 80 },
    { UniqueID: 'L-JAN', Title: 'January', DueDate: '2027-01-04', Status: 'Reviewed', FitScore: 87 },
    { UniqueID: 'L-MAY', Title: 'May', DueDate: '2027-05-31', Status: 'New', FitScore: 50 },
    { UniqueID: 'L-JUN', Title: 'Out of window', DueDate: '2027-06-01', Status: 'New', FitScore: 90 },
    { UniqueID: 'L-PAST', Title: 'Past', DueDate: '2026-11-30', Status: 'New', FitScore: 90 },
    { UniqueID: 'L-CLOSED', Title: 'Closed', DueDate: '2026-12-20', Status: 'Closed', FitScore: 90 },
    { UniqueID: 'L-UND-HI', Title: 'Undated good', DueDate: '', Status: 'New', FitScore: 55 },
    { UniqueID: 'L-UND-LO', Title: 'Undated weak', DueDate: '', Status: 'New', FitScore: 20 },
  ],
  project: [
    { UniqueID: 'P-POC', Title: 'PoC', Stage: 'PoC', Status: 'Signal', FitScore: 40, DueDate: '' },
    { UniqueID: 'P-SIG', Title: 'Program change', Stage: 'Signal', Status: 'Signal', FitScore: 30, DueDate: '' },
    { UniqueID: 'P-DEC', Title: 'Dated project', Stage: 'Registered', Status: 'Signal', FitScore: 45, DueDate: '2026-12-18', NextStep: 'Call partner AM' },
  ],
};
test('6-month window, monthly buckets, undated active projects, ranking and next actions', () => {
  const p = core.pipeline6mo(rows, '2026-12-01T12:00:00Z');
  assert.equal(p.from, '2026-12-01'); assert.equal(p.to, '2027-06-01');
  assert.deepEqual(Array.from(p.buckets).map((b) => b.month), ['2026-12', '2027-01', '2027-02', '2027-03', '2027-04', '2027-05', 'undated']);
  const ids = (m) => Array.from(p.buckets.find((b) => b.month === m).items).map((i) => i.unique_id);
  assert.deepEqual(ids('2026-12'), ['L-SOON', 'P-DEC']);   // 60+15 beats 45+15
  assert.deepEqual(ids('2027-01'), ['L-JAN']); assert.deepEqual(ids('2027-05'), ['L-MAY']);
  assert.deepEqual(ids('undated'), ['L-UND-HI', 'P-POC']);
  const all = p.buckets.flatMap((b) => Array.from(b.items).map((i) => i.unique_id));
  for (const x of ['L-JUN', 'L-PAST', 'L-CLOSED', 'L-UND-LO', 'P-SIG']) assert.ok(!all.includes(x), x);
  const soon = p.buckets[0].items[0];
  assert.equal(soon.urgency_bonus, 15); assert.equal(soon.priority, 75); assert.equal(soon.next_action, 'Review documents and decide go/no-go by 2026-12-04');
  assert.equal(p.buckets[1].items[0].next_action, 'Prepare response; due 2027-01-04');
  assert.equal(p.buckets[0].items[1].next_action, 'Call partner AM');
  assert.equal(p.count, 7);
  assert.match(p.buckets[2].items[0].next_action, /^Confirm DR approval .*2027-02-10/);
});
