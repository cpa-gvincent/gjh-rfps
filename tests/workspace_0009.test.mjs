import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ROOT } from '../lib/registry.mjs';

const MIG = path.join(ROOT, 'supabase/migrations');
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();
const BACKFILL = fs.readFileSync(path.join(MIG, '0009_opportunity_backfill.sql'), 'utf8');

test('0009: deterministic idempotent legacy backfill preserves legacy records', async (t) => {
  const db = new PGlite();
  const asRole = async (role, claims, fn) => {
    await db.exec(`set role ${role}; select set_config('request.jwt.claims', '${JSON.stringify(claims || {}).replace(/'/g, "''")}', false);`);
    try { return await fn(); } finally { await db.exec(`reset role; select set_config('request.jwt.claims', '', false);`); }
  };
  const svc = (sql, params = []) => asRole('service_role', {}, () => db.query(sql, params));

  await db.exec(fs.readFileSync(path.join(ROOT, 'tests/supabase_shim.sql'), 'utf8'));
  for (const f of files) await db.exec(fs.readFileSync(path.join(MIG, f), 'utf8'));

  await svc(`insert into rfps.opportunities_license
    (unique_id, title, agency, source, source_id, link, posted_date, due_date, status, fit_score, partner_id, partner_ref, first_seen, last_checked)
    values
    ('SYN-0009-L1', 'Legacy license one', 'Synthetic Agency', 'bidprime', 'BP-0009-L1', 'https://example.test/l1', '2026-11-01', '2027-01-10', 'Pursuing', 67, 'synthetic-partner', 'DR-0009', '2026-11-02T12:00:00Z', '2026-12-01T12:00:00Z'),
    ('SYN-0009-L2', 'Legacy license two', 'Synthetic Agency', null, null, 'https://example.test/l2', null, null, 'Reviewed', null, null, null, '2026-11-03T12:00:00Z', null)`);
  await svc(`insert into rfps.projects
    (unique_id, title, customer, partner_id, stage, source, source_id, link, first_seen_date, due_date, status, fit_score, partner_ref, created_at)
    values
    ('SYN-0009-P1', 'Legacy project one', 'Synthetic Customer', 'zoom', 'Registered', 'zoom', 'ZOOM-0009', 'https://example.test/p1', '2026-11-04', '2027-02-20', 'Pursuing', 88, 'ZDR-0009', '2026-11-04T12:00:00Z')`);
  const legacyLicenseDoc = (await svc(`insert into rfps.documents
    (track, unique_id, category, filename, mime, size_bytes, sha256, storage_provider, storage_path, source_url, source_id, version, fetched_at)
    values ('license', 'SYN-0009-L1', 'solicitation', 'legacy-l1.pdf', 'application/pdf', 1234, repeat('d', 64),
      'supabase', 'license/solicitation/SYN-0009-L1/v1/legacy-l1.pdf', 'https://example.test/l1.pdf', 'BP-0009-L1', 1, '2026-11-05T12:00:00Z')
    returning id`)).rows[0].id;
  const legacyProjectDoc = (await svc(`insert into rfps.documents
    (track, unique_id, category, filename, sha256, storage_provider, storage_path, source_url, version, fetched_at)
    values ('project', 'SYN-0009-P1', 'pricing', 'legacy-p1.xlsx', repeat('e', 64),
      'supabase', 'project/pricing/SYN-0009-P1/v1/legacy-p1.xlsx', 'https://example.test/p1.xlsx', 1, '2026-11-06T12:00:00Z')
    returning id`)).rows[0].id;

  const legacyBefore = (await svc(`select unique_id, status::text, due_date::text, link, fit_score, partner_id from rfps.opportunities_license order by unique_id`)).rows;
  const projectBefore = (await svc(`select unique_id, status::text, due_date::text, link, fit_score, partner_id from rfps.projects order by unique_id`)).rows;
  const docsBefore = (await svc(`select id, unique_id, version, storage_path from rfps.documents order by id`)).rows;

  await db.exec(BACKFILL);
  const first = (await svc(`select
    (select count(*)::int from rfps.opportunity) opportunities,
    (select count(*)::int from rfps.opportunity_alias) aliases,
    (select count(*)::int from rfps.opportunity_path) paths,
    (select count(*)::int from rfps.opportunity_source) sources,
    (select count(*)::int from rfps.milestone) milestones,
    (select count(*)::int from rfps.document_asset) assets,
    (select count(*)::int from rfps.document_version) versions,
    (select count(*)::int from rfps.document_legacy_link) legacy_links,
    (select count(*)::int from rfps.document_link) document_links,
    (select count(*)::int from rfps.fit_assessment) assessments,
    (select count(*)::int from rfps.partner_plan) partner_plans,
    (select count(*)::int from rfps.activity_event where event_type = 'backfill') events`)).rows[0];
  await db.exec(BACKFILL);
  const second = (await svc(`select
    (select count(*)::int from rfps.opportunity) opportunities,
    (select count(*)::int from rfps.opportunity_alias) aliases,
    (select count(*)::int from rfps.opportunity_path) paths,
    (select count(*)::int from rfps.opportunity_source) sources,
    (select count(*)::int from rfps.milestone) milestones,
    (select count(*)::int from rfps.document_asset) assets,
    (select count(*)::int from rfps.document_version) versions,
    (select count(*)::int from rfps.document_legacy_link) legacy_links,
    (select count(*)::int from rfps.document_link) document_links,
    (select count(*)::int from rfps.fit_assessment) assessments,
    (select count(*)::int from rfps.partner_plan) partner_plans,
    (select count(*)::int from rfps.activity_event where event_type = 'backfill') events`)).rows[0];

  assert.deepEqual(first, {
    opportunities: 3, aliases: 3, paths: 3, sources: 3, milestones: 2, assets: 2, versions: 2,
    legacy_links: 2, document_links: 2, assessments: 2, partner_plans: 2, events: 3,
  });
  assert.deepEqual(second, first);

  await t.test('legacy IDs, statuses, deadlines, links and documents are not changed', async () => {
    assert.deepEqual((await svc(`select unique_id, status::text, due_date::text, link, fit_score, partner_id from rfps.opportunities_license order by unique_id`)).rows, legacyBefore);
    assert.deepEqual((await svc(`select unique_id, status::text, due_date::text, link, fit_score, partner_id from rfps.projects order by unique_id`)).rows, projectBefore);
    assert.deepEqual((await svc(`select id, unique_id, version, storage_path from rfps.documents order by id`)).rows, docsBefore);
  });

  await t.test('stable public IDs, aliases, alert dates and unverified deadlines', async () => {
    const rows = (await svc(`select o.public_id, o.track, a.legacy_unique_id, p.public_id path_public_id, p.stage,
        s.source_id, s.external_id, s.first_seen_at::text alerted_at,
        m.occurs_on::text deadline, m.citation, m.verification
      from rfps.opportunity o
      join rfps.opportunity_alias a on a.opportunity_id = o.id and a.is_primary
      join rfps.opportunity_path p on p.opportunity_id = o.id and p.is_primary
      join rfps.opportunity_source s on s.opportunity_id = o.id and s.is_primary
      left join rfps.milestone m on m.path_id = p.id and m.kind = 'response_due' and m.superseded_by_id is null
      order by a.legacy_unique_id`)).rows;
    assert.equal(rows.length, 3);
    assert.match(rows[0].public_id, /^OPP-L-[A-F0-9]{16}$/);
    assert.match(rows[0].path_public_id, /^PTH-L-[A-F0-9]{16}$/);
    assert.equal(rows[0].legacy_unique_id, 'SYN-0009-L1');
    assert.equal(rows[0].alerted_at, '2026-11-02 12:00:00+00');
    assert.equal(rows[0].deadline, '2027-01-10');
    assert.equal(rows[0].citation, null);
    assert.equal(rows[0].verification, 'unverified');
    assert.equal(rows[2].legacy_unique_id, 'SYN-0009-P1');
    assert.equal(rows[2].public_id.startsWith('OPP-P-'), true);
    assert.equal(rows[2].stage, 'Registered');
    assert.equal(rows[2].deadline, '2027-02-20');
  });

  await t.test('legacy documents map one-to-one to immutable canonical versions and links', async () => {
    const docs = (await svc(`select l.document_id, l.document_version_id, v.filename, v.storage_path, a.asset_key, dl.opportunity_id, dl.path_id
      from rfps.document_legacy_link l
      join rfps.document_version v on v.id = l.document_version_id
      join rfps.document_asset a on a.id = v.asset_id
      join rfps.document_link dl on dl.document_version_id = v.id
      order by l.document_id`)).rows;
    assert.equal(docs.length, 2);
    assert.deepEqual(docs.map((d) => d.document_id).sort((a, b) => a - b), [legacyLicenseDoc, legacyProjectDoc].sort((a, b) => a - b));
    assert.equal(docs.every((d) => d.opportunity_id && d.path_id), true);
    assert.equal(docs[0].storage_path, 'license/solicitation/SYN-0009-L1/v1/legacy-l1.pdf');
    assert.equal(docs[1].storage_path, 'project/pricing/SYN-0009-P1/v1/legacy-p1.xlsx');
  });

  await t.test('fit scores and partner links are retained without pretending to be current approval', async () => {
    const assessments = (await svc(`select score, is_current, created_by from rfps.fit_assessment order by score`)).rows;
    assert.deepEqual(assessments, [
      { score: 67, is_current: false, created_by: 'backfill' },
      { score: 88, is_current: false, created_by: 'backfill' },
    ]);
    const plans = (await svc(`select partner_id, status::text, deal_reg_ref from rfps.partner_plan order by partner_id`)).rows;
    assert.deepEqual(plans, [
      { partner_id: 'synthetic-partner', status: 'not_started', deal_reg_ref: 'DR-0009' },
      { partner_id: 'zoom', status: 'not_started', deal_reg_ref: 'ZDR-0009' },
    ]);
  });

  await t.test('workspace and queue expose backfilled real shapes and missing citations', async () => {
    const workspace = (await svc(`select public_id, document_count, alert_missing, deadline_missing, deadline_unverified, deadline_uncited
      from rfps.v_opportunity_workspace order by public_id`)).rows;
    assert.equal(workspace.length, 3);
    assert.equal(workspace.every((r) => r.alert_missing === false), true);
    assert.equal(workspace.filter((r) => r.deadline_missing).length, 1);
    assert.equal(workspace.filter((r) => r.deadline_unverified).length, 2);
    assert.equal(workspace.filter((r) => r.deadline_uncited).length, 2);
    const reasons = (await svc(`select reason, count(*)::int n from rfps.v_review_queue group by reason order by reason`)).rows;
    assert.equal(reasons.find((r) => r.reason === 'missing_deadline').n, 1);
    assert.equal(reasons.find((r) => r.reason === 'unverified_deadline').n, 2);
    assert.equal(reasons.find((r) => r.reason === 'uncited_deadline').n, 2);
  });
});
