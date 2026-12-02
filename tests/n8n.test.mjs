import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT } from '../lib/registry.mjs';
import { runNode } from './n8n_harness.mjs';
import { loadCore } from '../lib/core.mjs';
execFileSync('python3', [path.join(ROOT, 'n8n/build.py')], { stdio: 'ignore' });
const dir = path.join(ROOT, 'n8n/workflows');
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const pipe = JSON.parse(fs.readFileSync(path.join(ROOT, 'config/pipeline.json'), 'utf8'));
for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) test(`workflow ${f}: valid, prefixed, code compiles, no credentials`, () => {
  const wf = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  assert.match(wf.name, /^OPB - /); assert.equal(wf.settings.timezone, 'America/Chicago');
  const names = new Set(wf.nodes.map((n) => n.name));
  for (const [from, c] of Object.entries(wf.connections)) { assert.ok(names.has(from), from); for (const outs of c.main) for (const o of outs || []) assert.ok(names.has(o.node), o.node); }
  for (const n of wf.nodes) { assert.equal(n.credentials, undefined, n.name); if (n.parameters?.jsCode) new AsyncFunction('$input', '$', n.parameters.jsCode); }
});
import { SEED_LICENSE, SCENARIO } from './fixtures/synthetic.mjs';
const msgs = SCENARIO;
test('email intake node emits license rows + log rows', async () => {
  const { out } = await runNode('email_intake', 'Route + Parse + Score', { named: { 'Gmail Trigger': msgs, 'Read Existing Rows': [] } });
  assert.ok(out.some((r) => r._kind === 'row' && r.UniqueID === 'ZOOM-DR-900001'));
});
test('partner projects intake emits project rows', async () => {
  const { out } = await runNode('partner_projects_intake', 'Route + Parse + Score', { named: { 'Gmail Trigger': msgs, 'Read Existing Rows': [] } });
  assert.ok(out.filter((r) => r._kind === 'row').length >= 3);
});
test('SAM monitor: one call/day query and code-side NAICS filter', async () => {
  const q = (await runNode('sam_gov_monitor', 'Build SAM Query', {})).out; assert.equal(q.length, 1); assert.equal(q[0].limit, 1000);
  const { out } = await runNode('sam_gov_monitor', 'Filter + Score SAM Results', { input: [{ opportunitiesData: [
    { noticeId: 'abc', title: 'Adobe Creative Cloud software license renewal', type: 'Solicitation', naicsCode: '513210', responseDeadLine: '2026-12-20', postedDate: '2026-11-30' },
    { noticeId: 'x', title: 'Roof repair', type: 'Solicitation', naicsCode: '236220' }] }], named: { 'Read Existing Rows': [] } });
  assert.deepEqual(out.map((r) => r.UniqueID), ['SAM-abc']);
});
test('daily digest builds', async () => {
  const core = loadCore(); const seed = JSON.parse(JSON.stringify(SEED_LICENSE));
  const res = core.runPipeline({ existing: { license: seed, project: [] }, messages: msgs, reclassify: true, keepPast: true });
  const L = res.rows.license.map(core.toSheetRow), P = res.rows.project.map(core.toSheetRow);
  const { out } = await runNode('daily_digest', 'Build Digest HTML', { named: { 'Read Opportunities': L, 'Read Projects': P } });
  assert.match(out[0].subject, /Opp Pipeline/);
});
test('mailbox intakes: one generated workflow per mailbox with n8n.generate (credential by name only), none for george', () => {
  const ls = fs.readdirSync(dir).filter((f) => f.startsWith('mailbox_')).sort();
  assert.deepEqual(ls, ['mailbox_consult.json', 'mailbox_proj.json', 'mailbox_reqsgjh.json']);
  const wf = JSON.parse(fs.readFileSync(path.join(dir, 'mailbox_consult.json'), 'utf8'));
  const trig = wf.nodes.find((n) => n.name === 'Mail Trigger');
  assert.equal(trig.type, 'n8n-nodes-base.gmailTrigger'); assert.match(trig.parameters.filters.q, /bidprime\.com/);
  assert.match(wf.nodes.find((n) => n.name === 'Setup Note').parameters.content, /Gmail consult@gjh-inc\.com/);
  const proj = JSON.parse(fs.readFileSync(path.join(dir, 'mailbox_proj.json'), 'utf8'));
  assert.ok(proj.nodes.some((n) => n.name === 'Upsert Projects') && proj.nodes.some((n) => n.name === 'Upsert Licenses'));
  for (const k of Object.keys(pipe.n8n.workflow_ids)) assert.ok(!k.startsWith('mailbox_'), 'mailbox workflows are not deployed until approved');
});
test('mailbox intake node routes BidPrime mail via Mail Trigger', async () => {
  const { BIDPRIME } = await import('./fixtures/synthetic.mjs');
  const m = Object.values(BIDPRIME)[0]; const msg = Array.isArray(m) ? m[0] : m;
  const { out } = await runNode('mailbox_consult', 'Route + Parse + Score (license)', { named: { 'Mail Trigger': [msg], 'Read Existing Licenses': [] } });
  assert.ok(out.some((r) => r._kind === 'row' && /^BP-/.test(r.UniqueID)));
});
test('document capture workflow: classify -> register (rpc) -> upload to rfp-docs', () => {
  const wf = JSON.parse(fs.readFileSync(path.join(dir, 'document_capture.json'), 'utf8'));
  const names = wf.nodes.map((n) => n.name);
  for (const n of ['Gmail Trigger', 'Classify + Plan Documents', 'Register Document', 'Merge Plan + Result', 'Upload to Storage']) assert.ok(names.includes(n), n);
  assert.match(wf.nodes.find((n) => n.name === 'Upload to Storage').parameters.url, /storage\/v1\/object\/rfp-docs\//);
});
