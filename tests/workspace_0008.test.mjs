import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ROOT } from '../lib/registry.mjs';

const MIG = path.join(ROOT, 'supabase/migrations');
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

test('0008: workspace, review queue, approval queue and detail views', async (t) => {
  const db = new PGlite();
  const asRole = async (role, claims, fn) => {
    await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims || {}).replace(/'/g, "''")}', false);`);
    try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
  };
  const svc = (sql, params = []) => asRole('service_role', {}, () => db.query(sql, params));
  const asUser = (email, sql, params = []) => asRole('authenticated', { email }, () => db.query(sql, params));

  await db.exec(fs.readFileSync(path.join(ROOT, 'tests/supabase_shim.sql'), 'utf8'));
  for (const f of files) await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));

  const opp = (await svc(`insert into rfps.opportunity (public_id, track, title, lifecycle, canonical_url)
    values ('OPP-L-900208', 'license', 'Synthetic 0008 workspace', 'pursuing', 'https://example.test/opp/8') returning id`)).rows[0].id;
  const primary = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, is_primary)
    values ('PTH-L-900208', $1, 'license', 'GJH direct', 'qualifying', true) returning id`, [opp])).rows[0].id;
  const partner = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, owner_kind, partner_id)
    values ('PTH-L-900209', $1, 'license', 'Partner resale', 'proposed', 'partner', 'synthetic-partner') returning id`, [opp])).rows[0].id;
  await svc(`insert into rfps.opportunity_source (opportunity_id, path_id, source_id, external_id, url, is_primary, first_seen_at)
    values ($1, $2, 'bidprime', 'BP-0008', 'https://example.test/bp/8', true, '2026-11-01T12:00:00Z')`, [opp, primary]);
  const deadline = (await svc(`insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on, source_id, source_url, citation, verification)
    values ($1, $2, 'response_due', '2027-02-15', 'bidprime', 'https://example.test/rfp/8', 'Section 2, p. 3', 'cited') returning id`,
    [opp, primary])).rows[0].id;
  const asset = (await svc(`insert into rfps.document_asset (opportunity_id, path_id, asset_key, category, filename)
    values ($1, $2, 'synthetic:0008:solicitation', 'solicitation', 'synthetic-0008.pdf') returning id`, [opp, primary])).rows[0].id;
  const version = (await svc(`insert into rfps.document_version (asset_id, version, filename, sha256, source_url)
    values ($1, 1, 'synthetic-0008.pdf', repeat('c', 64), 'https://example.test/rfp/8.pdf') returning id`, [asset])).rows[0].id;
  const evidence = (await svc(`insert into rfps.evidence (opportunity_id, path_id, document_version_id, claim, quote, source_url)
    values ($1, $2, $3, 'Deadline claim', 'Due 15 February 2027', 'https://example.test/rfp/8') returning id`, [opp, primary, version])).rows[0].id;
  await svc(`insert into rfps.document_link (document_version_id, opportunity_id, path_id, milestone_id, link_kind)
    values ($1, $2, $3, $4, 'milestone')`, [version, opp, primary, deadline]);
  const run = (await svc(`insert into rfps.analysis_run (opportunity_id, path_id, source, external_run_id, status)
    values ($1, $2, 'synthetic', 'RUN-0008', 'ok') returning id`, [opp, primary])).rows[0].id;
  await svc(`insert into rfps.fit_assessment (opportunity_id, path_id, analysis_run_id, score, summary, is_current)
    values ($1, $2, $3, 81, 'Synthetic fit', true)`, [opp, primary, run]);
  await svc(`insert into rfps.fit_gap (opportunity_id, path_id, code, label, severity, mandatory, owner)
    values ($1, $2, 'missing-form', 'Missing mandatory form', 'high', true, 'george')`, [opp, primary]);
  await svc(`insert into rfps.blocker (opportunity_id, path_id, title, owner)
    values ($1, $2, 'Awaiting amendment', 'consult')`, [opp, primary]);
  await svc(`insert into rfps.partner_plan (opportunity_id, path_id, partner_id, status, deal_reg_ref)
    values ($1, $2, 'synthetic-partner', 'submitted', 'DR-SYN-8')`, [opp, partner]);
  await svc(`insert into rfps.staleness (opportunity_id, path_id, subject_kind, document_version_id, reason)
    values ($1, $2, 'document_version', $3, 'A new amendment arrived')`, [opp, primary, version]);
  await svc(`insert into rfps.activity_event (opportunity_id, path_id, event_type, actor, summary)
    values ($1, $2, 'note', 'george', 'Synthetic workspace note')`, [opp, primary]);

  await t.test('workspace and path views expose deadlines, alert date, counts and missing flags', async () => {
    const row = (await svc(`select * from rfps.v_opportunity_workspace where opportunity_id = $1`, [opp])).rows[0];
    assert.equal(row.public_id, 'OPP-L-900208');
    assert.equal(row.primary_path_public_id, 'PTH-L-900208');
    assert.equal(row.path_count, 2);
    assert.equal(row.partner_path_count, 1);
    assert.equal(row.official_deadline.toISOString().slice(0, 10), '2027-02-15');
    assert.equal(row.deadline_source_url, 'https://example.test/rfp/8');
    assert.equal(row.deadline_citation, 'Section 2, p. 3');
    assert.equal(row.deadline_verification, 'cited');
    assert.equal(row.deadline_missing, false);
    assert.equal(row.alert_source_id, 'bidprime');
    assert.equal(row.alert_missing, false);
    assert.equal(row.document_count, 1);
    assert.equal(row.open_gap_count, 1);
    assert.equal(row.mandatory_open_gap_count, 1);
    assert.equal(row.open_blocker_count, 1);
    assert.equal(row.active_stale_count, 1);
    assert.equal(row.partner_plan_count, 1);
    assert.equal(row.has_current_assessment, true);
    assert.equal(row.opportunity_url, '/opportunities/OPP-L-900208');
    const paths = (await svc(`select path_public_id, owner_kind, partner_id, deadline_missing, path_url
      from rfps.v_opportunity_paths where opportunity_id = $1 order by path_public_id`, [opp])).rows;
    assert.deepEqual(paths, [
      { path_public_id: 'PTH-L-900208', owner_kind: 'gjh', partner_id: null, deadline_missing: false, path_url: '/opportunities/OPP-L-900208/paths/PTH-L-900208' },
      { path_public_id: 'PTH-L-900209', owner_kind: 'partner', partner_id: 'synthetic-partner', deadline_missing: true, path_url: '/opportunities/OPP-L-900208/paths/PTH-L-900209' },
    ]);
  });

  await t.test('review queue includes stale, blocker, mandatory gap, missing deadline and missing assessment', async () => {
    const rows = (await svc(`select reason, priority, owner, review_url from rfps.v_review_queue where opportunity_id = $1 order by priority desc, reason`, [opp])).rows;
    const reasons = rows.map((r) => r.reason);
    for (const reason of ['stale_subject', 'open_blocker', 'mandatory_gap', 'missing_deadline', 'missing_assessment']) {
      assert.equal(reasons.includes(reason), true, reason);
    }
    assert.equal(rows.find((r) => r.reason === 'stale_subject').priority, 100);
    assert.equal(rows.find((r) => r.reason === 'open_blocker').owner, 'consult');
    assert.equal(rows.find((r) => r.reason === 'mandatory_gap').owner, 'george');
    assert.equal(rows.find((r) => r.reason === 'missing_deadline').review_url, '/opportunities/OPP-L-900208/paths/PTH-L-900209');
  });

  await t.test('documents and detail views expose linked records without losing legacy ids', async () => {
    const docs = (await svc(`select opportunity_public_id, path_public_id, filename, version, legacy_document_id, link_kind
      from rfps.v_opportunity_documents where opportunity_id = $1`, [opp])).rows;
    assert.deepEqual(docs, [{
      opportunity_public_id: 'OPP-L-900208', path_public_id: 'PTH-L-900208', filename: 'synthetic-0008.pdf',
      version: 1, legacy_document_id: null, link_kind: 'milestone',
    }]);
    assert.equal((await svc(`select count(*)::int n from rfps.v_document_index where opportunity_id = $1`, [opp])).rows[0].n, 1);
    const detail = (await svc(`select detail from rfps.v_opportunity_detail where opportunity_id = $1`, [opp])).rows[0].detail;
    assert.equal(detail.opportunity.public_id, 'OPP-L-900208');
    assert.equal(detail.paths.length, 2);
    assert.equal(detail.milestones.length, 1);
    assert.equal(detail.documents.length, 1);
    assert.equal(detail.gaps.length, 1);
    assert.equal(detail.gaps[0].owner, 'george');
    assert.equal(detail.partner_plans[0].partner_id, 'synthetic-partner');
    assert.equal(detail.blockers[0].owner, 'consult');
    assert.equal(detail.stale.length, 1);
    assert.equal(detail.evidence.length, 1);
    assert.equal(detail.sources.length, 1);
    assert.equal(detail.activity[0].summary, 'Synthetic workspace note');
  });

  await t.test('approval queue stays empty until every path is reviewed and clear', async () => {
    assert.equal((await svc(`select count(*)::int n from rfps.v_approval_queue where opportunity_id = $1`, [opp])).rows[0].n, 0);
    await svc(`update rfps.staleness set status = 'cleared', cleared_at = now(), cleared_by = 'george', cleared_reason = 'reviewed' where opportunity_id = $1 and status = 'active'`, [opp]);
    await svc(`update rfps.blocker set status = 'resolved', resolved_at = now(), resolution = 'amendment received' where opportunity_id = $1 and status = 'open'`, [opp]);
    await svc(`update rfps.fit_gap set status = 'resolved', resolved_at = now(), resolution = 'form attached' where opportunity_id = $1 and status = 'open'`, [opp]);
    await svc(`insert into rfps.milestone (opportunity_id, path_id, kind, occurs_on, source_id, source_url, citation, verification)
      values ($1, $2, 'response_due', '2027-03-01', 'synthetic', 'https://example.test/partner/8', 'Partner instructions', 'human_confirmed')`, [opp, partner]);
    await svc(`insert into rfps.analysis_run (opportunity_id, path_id, source, external_run_id, status)
      values ($1, $2, 'synthetic', 'RUN-0008-PARTNER', 'ok')`, [opp, partner]);
    await svc(`insert into rfps.fit_assessment (opportunity_id, path_id, score, summary, is_current)
      values ($1, $2, 75, 'Partner fit', true)`, [opp, partner]);
    const approved = (await svc(`select public_id, primary_path_public_id from rfps.v_approval_queue where opportunity_id = $1`, [opp])).rows;
    assert.deepEqual(approved, [{ public_id: 'OPP-L-900208', primary_path_public_id: 'PTH-L-900208' }]);
  });

  await t.test('RLS applies through every view', async () => {
    const stranger = await asUser('someone@example.test', `select
      (select count(*)::int from rfps.v_opportunity_workspace) workspace,
      (select count(*)::int from rfps.v_opportunity_paths) paths,
      (select count(*)::int from rfps.v_review_queue) queue,
      (select count(*)::int from rfps.v_opportunity_detail) detail`);
    assert.deepEqual(stranger.rows[0], { workspace: 0, paths: 0, queue: 0, detail: 0 });
    const george = await asUser('george@gjh-inc.com', `select
      (select count(*)::int from rfps.v_opportunity_workspace where opportunity_id = $1) workspace,
      (select count(*)::int from rfps.v_opportunity_paths where opportunity_id = $1) paths,
      (select count(*)::int from rfps.v_opportunity_detail where opportunity_id = $1) detail`, [opp]);
    assert.deepEqual(george.rows[0], { workspace: 1, paths: 2, detail: 1 });
    await assert.rejects(asUser('george@gjh-inc.com', `insert into rfps.v_opportunity_workspace (public_id) values ('blocked')`));
  });
});
