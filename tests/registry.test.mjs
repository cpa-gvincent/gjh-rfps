import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRegistry, validateRegistry } from '../lib/registry.mjs';
const R = loadRegistry();
test('registry validates', () => assert.deepEqual(validateRegistry(R), []));
test('both tracks configured separately', () => {
  assert.equal(R.tracks.license.sheet_tab, 'Licenses'); assert.equal(R.tracks.project.sheet_tab, 'Projects');
  assert.notEqual(R.tracks.license.clickup.list_id, R.tracks.project.clickup.list_id);
});
test('required partners present; Zoom first-class', () => {
  const ids = Object.keys(R.partners).sort();
  for (const p of ['anthropic', 'databricks', 'omnissa', 'openai', 'snowflake', 'zoom']) assert.ok(ids.includes(p), p);
  const zoom = R.partners.zoom; assert.equal(zoom.priority, 1);
});
test('every enabled email source names an intake workflow and a parser', () => {
  for (const s of R.sources.filter((s) => s.enabled !== false && s.type === 'email_pattern')) { assert.ok(s.intake, s.id + ' intake'); assert.ok(s.parser, s.id + ' parser'); }
});
test('SAM.gov stays inside the daily budget', () => {
  const rl = R.sources.find((s) => s.id === 'sam_gov').rate_limit;
  const used = Object.values(rl.budget).filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
  assert.ok(used <= 10, 'fits the 10/day no-role key; used ' + used);
});
