import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ROOT } from '../lib/registry.mjs';

const MIG = path.join(ROOT, 'supabase/migrations');
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

test('0007: documents, evidence, milestones, partner paths and review state', async (t) => {
  const db = new PGlite();
  const asRole = async (role, claims, fn) => {
    await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims || {}).replace(/'/g, "''")}', false);`);
    try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
  };
  const svc = (sql, params = []) => asRole('service_role', {}, () => db.query(sql, params));
  const asUser = (email, sql, params = []) => asRole('authenticated', { email }, () => db.query(sql, params));

  await db.exec(fs.readFileSync(path.join(ROOT, 'tests/supabase_shim.sql'), 'utf8'));
  for (const f of files) await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));

  const opp = (await svc(`insert into rfps.opportunity (public_id, track, title, lifecycle)
    values ('OPP-L-900107', 'license', 'Synthetic 0007 opportunity', 'pursuing') returning id`)).rows[0].id;
  const gjhPath = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, is_primary)
    values ('PTH-L-900107', $1, 'license', 'GJH direct', 'qualifying', true) returning id`, [opp])).rows[0].id;
  const partnerPath = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, owner_kind, partner_id)
    values ('PTH-L-900108', $1, 'license', 'Partner resale', 'proposed', 'partner', 'synthetic-partner') returning id`, [opp])).rows[0].id;

  await svc(`insert into rfps.opportunities_license (unique_id, title, agency, source, source_id, link, due_date, status)
    values ('SYN-0007-LEGACY', 'Legacy synthetic license', 'Synthetic Agency', 'bidprime', 'BP-0007', 'https://example.test/rfp/7', '2027-01-15', 'Pursuing')`);
  const legacyDoc = (await svc(`insert into rfps.documents (track, unique_id, category, filename, sha256, source_url)
    values ('license', 'SYN-0007-LEGACY', 'solicitation', 'synthetic-rfp.pdf', repeat('a', 64), 'https://example.test/rfp/7.pdf') returning id`)).rows[0].id;

  const asset = (await svc(`insert into rfps.document_asset (opportunity_id, path_id, asset_key, category, filename)
    values ($1, $2, 'synthetic:0007:solicitation', 'solicitation', 'synthetic-rfp.pdf') returning id`, [opp, gjhPath])).rows[0].id;
  const version = (await svc(`insert into rfps.document_version (asset_id, version, filename, sha256, source_url, created_by)
    values ($1, 1, 'synthetic-rfp.pdf', repeat('a', 64), 'https://example.test/rfp/7.pdf', 'synthetic') returning id`, [asset])).rows[0].id;
  await svc(`insert into rfps.document_legacy_link (document_id, document_version_id) values ($1, $2)`, [legacyDoc, version]);

  const evidence = (await svc(`insert into rfps.evidence (opportunity_id, path_id, document_version_id, claim, quote, source_url, page_ref)
    values ($1, $2, $3, 'Proposals are due at the stated time', 'Due 15 January 2027', 'https://example.test/rfp/7', 'p. 4') returning id`,
    [opp, gjhPath, version])).rows[0].id;
  const milestone = (await svc(`insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on, source_id, source_url, citation, evidence_id, verification)
    values ($1, $2, 'response_due', '2027-01-15', 'synthetic', 'https://example.test/rfp/7', 'Section 1.2, p. 4', $3, 'cited') returning id`,
    [opp, gjhPath, evidence])).rows[0].id;
  await svc(`insert into rfps.document_link (document_version_id, opportunity_id, path_id, milestone_id, link_kind)
    values ($1, $2, $3, $4, 'milestone')`, [version, opp, gjhPath, milestone]);
  await svc(`insert into rfps.analysis_run (opportunity_id, path_id, source, external_run_id, status, summary)
    values ($1, $2, 'synthetic', 'RUN-0007', 'ok', 'Synthetic analysis')`, [opp, gjhPath]);
  const assessment = (await svc(`insert into rfps.fit_assessment (opportunity_id, path_id, score, summary, is_current)
    values ($1, $2, 72, 'Synthetic fit', true) returning id`, [opp, gjhPath])).rows[0].id;
  await svc(`insert into rfps.fit_gap (opportunity_id, path_id, assessment_id, code, label, severity, mandatory, owner)
    values ($1, $2, $3, 'partner-letter', 'Partner letter required', 'high', true, 'george')`, [opp, gjhPath, assessment]);
  await svc(`insert into rfps.partner_plan (opportunity_id, path_id, partner_id, status)
    values ($1, $2, 'synthetic-partner', 'submitted')`, [opp, partnerPath]);
  await svc(`insert into rfps.blocker (opportunity_id, path_id, title, owner)
    values ($1, $2, 'Need current amendment', 'george')`, [opp, gjhPath]);
  await svc(`insert into rfps.staleness (opportunity_id, path_id, subject_kind, document_version_id, reason)
    values ($1, $2, 'document_version', $3, 'New amendment arrived')`, [opp, gjhPath, version]);
  await svc(`insert into rfps.activity_event (opportunity_id, path_id, event_type, actor, summary)
    values ($1, $2, 'note', 'synthetic', 'Synthetic event')`, [opp, gjhPath]);

  await t.test('partner path ownership requires a partner id and stays separate', async () => {
    await assert.rejects(svc(`insert into rfps.opportunity_path (opportunity_id, kind, label, owner_kind)
      values ($1, 'license', 'Missing partner', 'partner')`, [opp]), /opportunity_path_owner_partner_chk/);
    const rows = (await svc(`select public_id, owner_kind, partner_id from rfps.opportunity_path where opportunity_id = $1 order by public_id`, [opp])).rows;
    assert.deepEqual(rows, [
      { public_id: 'PTH-L-900107', owner_kind: 'gjh', partner_id: null },
      { public_id: 'PTH-L-900108', owner_kind: 'partner', partner_id: 'synthetic-partner' },
    ]);
  });

  await t.test('official deadline is one current cited milestone per path', async () => {
    const row = (await svc(`select kind, occurs_on::text due, citation, verification, source_url from rfps.milestone where id = $1`, [milestone])).rows[0];
    assert.deepEqual(row, { kind: 'response_due', due: '2027-01-15', citation: 'Section 1.2, p. 4', verification: 'cited', source_url: 'https://example.test/rfp/7' });
    await assert.rejects(svc(`insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on)
      values ($1, $2, 'response_due', '2027-02-01')`, [opp, gjhPath]), /milestone_official_deadline/);
    await assert.rejects(svc(`insert into rfps.milestone (opportunity_id, path_id, kind) values ($1, $2, 'response_due')`, [opp, gjhPath]), /milestone_date_chk/);
  });

  await t.test('document versions are immutable and link to legacy rows', async () => {
    await assert.rejects(svc(`update rfps.document_version set filename = 'changed.pdf' where id = $1`, [version]), /document_version is append-only/);
    await assert.rejects(svc(`delete from rfps.document_version where id = $1`, [version]), /document_version is append-only/);
    const linked = (await svc(`select l.document_id, l.document_version_id, d.milestone_id
      from rfps.document_legacy_link l join rfps.document_link d on d.document_version_id = l.document_version_id
      where l.document_id = $1`, [legacyDoc])).rows[0];
    assert.deepEqual(linked, { document_id: legacyDoc, document_version_id: version, milestone_id: milestone });
  });

  await t.test('review state supports stale replacement, gaps, blockers and one active stale row', async () => {
    await assert.rejects(svc(`insert into rfps.staleness (opportunity_id, path_id, subject_kind, document_version_id, reason)
      values ($1, $2, 'document_version', $3, 'duplicate active stale')`, [opp, gjhPath, version]), /staleness_active/);
    const v2 = (await svc(`insert into rfps.document_version (asset_id, version, filename, sha256, source_url)
      values ($1, 2, 'synthetic-rfp-v2.pdf', repeat('b', 64), 'https://example.test/rfp/7-v2.pdf') returning id`, [asset])).rows[0].id;
    await svc(`update rfps.staleness set replacement_version_id = $1, status = 'cleared', cleared_at = now(), cleared_by = 'george', cleared_reason = 'replacement registered'
      where path_id = $2 and status = 'active'`, [v2, gjhPath]);
    const state = (await svc(`select status, replacement_version_id from rfps.staleness where path_id = $1`, [gjhPath])).rows[0];
    assert.deepEqual(state, { status: 'cleared', replacement_version_id: v2 });
    const counts = (await svc(`select
      (select count(*)::int from rfps.fit_gap where opportunity_id = $1 and mandatory and status = 'open') gaps,
      (select count(*)::int from rfps.blocker where opportunity_id = $1 and status = 'open') blockers,
      (select count(*)::int from rfps.partner_plan where path_id = $2) partner_plans`, [opp, partnerPath])).rows[0];
    assert.deepEqual(counts, { gaps: 1, blockers: 1, partner_plans: 1 });
  });

  await t.test('RLS hides new records from strangers and blocks allowlisted writes', async () => {
    const stranger = await asUser('someone@example.test', `select
      (select count(*)::int from rfps.milestone) milestones,
      (select count(*)::int from rfps.document_asset) assets,
      (select count(*)::int from rfps.fit_gap) gaps,
      (select count(*)::int from rfps.partner_plan) partners`);
    assert.deepEqual(stranger.rows[0], { milestones: 0, assets: 0, gaps: 0, partners: 0 });
    const george = await asUser('george@gjh-inc.com', `select
      (select count(*)::int from rfps.milestone) milestones,
      (select count(*)::int from rfps.document_asset) assets,
      (select count(*)::int from rfps.fit_gap) gaps,
      (select count(*)::int from rfps.partner_plan) partners`);
    assert.deepEqual(george.rows[0], { milestones: 1, assets: 1, gaps: 1, partners: 1 });
    await assert.rejects(asUser('george@gjh-inc.com', `update rfps.milestone set citation = 'blocked' where id = $1`, [milestone]));
    await assert.rejects(asUser('george@gjh-inc.com', `insert into rfps.blocker (opportunity_id, title) values ($1, 'blocked')`, [opp]));
    await assert.rejects(asRole('anon', {}, () => db.query(`select * from rfps.milestone`)));
  });

  await t.test('activity events are append-only', async () => {
    await assert.rejects(svc(`update rfps.activity_event set summary = 'changed' where opportunity_id = $1`, [opp]), /activity_event is append-only/);
    await assert.rejects(svc(`delete from rfps.activity_event where opportunity_id = $1`, [opp]), /activity_event is append-only/);
  });
});
