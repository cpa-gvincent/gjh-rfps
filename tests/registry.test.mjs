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
import { validateMailbox, validateSourceAccess, secretFindings } from '../lib/registry.mjs';
test('mailboxes: four seeded, credential references only, n8n generates one intake per mailbox (except george, served by existing intakes)', async () => {
  assert.deepEqual(R.mailboxes.map((m) => m.address).sort(), ['consult@gjh-inc.com', 'george@gjh-inc.com', 'proj@gjh-inc.com', 'reqsgjh@gmail.com']);
  assert.equal(R.mailboxes.find((m) => m.id === 'george').status, 'active');
  assert.deepEqual(validateMailbox({ ...R.mailboxes[0], credential_ref: 'ya29.supersecretvalue' }, R).length > 0, true);
  assert.ok(validateMailbox({ ...R.mailboxes[0], provider: 'pop3', feeds: { intakes: ['nope'] } }, R).length >= 2);
});
test('source auth/fetch/terms: browser needs allowed terms, credential_ref must be a reference, secrets rejected', () => {
  const base = { id: 't', enabled: true };
  assert.ok(validateSourceAccess({ ...base, fetch: { mode: 'browser' }, terms: { automation: 'unknown' } }).some((e) => /browser/.test(e)));
  assert.deepEqual(validateSourceAccess({ ...base, fetch: { mode: 'browser' }, terms: { automation: 'allowed' }, auth: { method: 'form', credential_ref: 'vault:Portal X', mfa: false } }), []);
  assert.ok(validateSourceAccess({ ...base, auth: { method: 'form', credential_ref: 'hunter2' } }).length);
  assert.ok(secretFindings({ auth: { password: 'x' } }).length);
  assert.ok(secretFindings({ k: 'sb_secret_abcdef' }).length);
  assert.deepEqual(secretFindings({ credential_ref: 'n8n:Gmail account' }), []);
});
