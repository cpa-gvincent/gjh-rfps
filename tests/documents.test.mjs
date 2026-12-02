import test from 'node:test';
import assert from 'node:assert/strict';
import { loadCore } from '../lib/core.mjs';
import { PORTAL } from './fixtures/synthetic.mjs';
const core = loadCore();
test('classifier: category from filename, then content, then subject', () => {
  const c = (d) => core.classifyDocument(d).category;
  assert.equal(c({ filename: 'RFP_27-001_Solicitation.pdf' }), 'solicitation');
  assert.equal(c({ filename: 'Addendum 2.pdf' }), 'amendment');
  assert.equal(c({ filename: 'Questions_and_Answers.docx' }), 'q_and_a');
  assert.equal(c({ filename: 'Attachment B - Price Form.xlsx' }), 'pricing');
  assert.equal(c({ filename: 'Exhibit A Scope of Work.pdf' }), 'specs_sow');
  assert.equal(c({ filename: 'W-9.pdf' }), 'forms_certs');
  assert.equal(c({ filename: 'Notice of Intent to Award.pdf' }), 'award');
  assert.equal(c({ filename: 'GJH_Proposal_final.pdf' }), 'submission');
  assert.equal(c({ filename: 'thread.eml' }), 'correspondence');
  assert.equal(c({ filename: 'scan001.pdf', text: 'REQUEST FOR PROPOSALS No. 27-001' }), 'solicitation');
  assert.equal(c({ filename: 'scan002.pdf', subject: 'Addendum 1 issued' }), 'amendment');
  assert.equal(c({ filename: 'photo.jpg' }), 'other');
  for (const x of ['solicitation', 'amendment', 'q_and_a', 'pricing', 'specs_sow', 'forms_certs', 'submission', 'award', 'correspondence', 'other']) assert.ok(Array.from(core.DOC_CATEGORIES).includes(x));
});
test('storage path template and safe filenames', () => {
  assert.equal(core.storagePath({ track: 'license', category: 'pricing', unique_id: 'PB-1/2', filename: 'Price Form (v2).xlsx', version: 3 }), 'license/pricing/PB-1_2/v3/Price_Form_v2.xlsx');
  assert.match(core.storagePath({ track: 'license', category: 'other', unique_id: 'X', filename: '../../etc/passwd' }), /^license\/other\/X\/v\{version\}\/etc_passwd$|^license\/other\/X\/v\{version\}\/[^/]+$/);
  assert.ok(!core.safeFilename('../../a').includes('/'));
});
test('dedupe by sha256 per opportunity, links by url', () => {
  const sha = 'a'.repeat(64);
  const r = core.dedupeDocuments([{ unique_id: 'A', sha256: sha }, { unique_id: 'A', sha256: sha }, { unique_id: 'B', sha256: sha }, { unique_id: 'A', source_url: 'https://x.test/a.pdf' }, { unique_id: 'A', source_url: 'https://x.test/a.pdf' }]);
  assert.equal(r.docs.length, 3); assert.equal(r.duplicates.length, 2);
});
test('documentsForMessage ties attachments + document links to the routed opportunity', () => {
  const [m, uid] = PORTAL.planetbids;
  const msg = { ...m, text: m.text + ' Addendum: https://vendors.planetbids.example/docs/Addendum_1.pdf ' };
  const p = core.documentsForMessage(msg, [{ filename: 'RFP-27-001 Pricing Sheet.xlsx', mime: 'application/vnd.ms-excel', size: 10, sha256: 'b'.repeat(64) }]);
  assert.equal(p.unique_id, uid); assert.equal(p.track, 'license');
  const cats = Array.from(p.docs).map((d) => d.category).sort();
  assert.deepEqual(cats, ['amendment', 'pricing']);
  const att = p.docs.find((d) => d.category === 'pricing');
  assert.equal(att.storage_path, `license/pricing/${uid}/v{version}/RFP-27-001_Pricing_Sheet.xlsx`);
  assert.equal(p.docs.find((d) => d.category === 'amendment').storage_provider, 'external_link');
  assert.equal(core.documentsForMessage({ id: 'x', from: 'nobody@nowhere.test', subject: 'hi', text: '' }, []).unique_id, null);
});
