import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { ROOT } from '../lib/registry.mjs';

const MIG = path.join(ROOT, 'supabase/migrations');
const files = fs.readdirSync(MIG).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort();

test('0006: opportunity identity, paths, aliases, sources, soft deletion and access', async (t) => {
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
    values ('OPP-L-900006', 'license', 'Synthetic opportunity', 'pursuing') returning id`)).rows[0].id;
  const pathA = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage, is_primary)
    values ('PTH-L-900006', $1, 'license', 'Primary resale path', 'qualifying', true) returning id`, [opp])).rows[0].id;
  const pathB = (await svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, label, stage)
    values ('PTH-L-900007', $1, 'license', 'Second resale path', 'proposed') returning id`, [opp])).rows[0].id;
  await svc(`insert into rfps.opportunity_alias (opportunity_id, track, legacy_unique_id, source_id, is_primary)
    values ($1, 'license', 'SYN-0006-A', 'bidprime', true)`, [opp]);
  await svc(`insert into rfps.opportunity_source (opportunity_id, path_id, source_id, external_id, url, is_primary)
    values ($1, $2, 'bidprime', 'BP-0006-1', 'https://example.test/bp/1', true)`, [opp, pathA]);

  await t.test('public IDs, alias uniqueness, source uniqueness and primary path', async () => {
    const generated = (await svc(`insert into rfps.opportunity (track, title) values ('project', 'Generated ID') returning public_id`)).rows[0].public_id;
    assert.match(generated, /^OPP-[A-F0-9]{12}$/);
    await assert.rejects(svc(`insert into rfps.opportunity (public_id, track, title) values ('OPP-L-900006', 'license', 'duplicate')`), /opportunity_public_id_key/);
    await assert.rejects(svc(`insert into rfps.opportunity_alias (opportunity_id, track, legacy_unique_id) values ($1, 'license', 'SYN-0006-A')`, [opp]), /opportunity_alias_legacy_key/);
    await assert.rejects(svc(`insert into rfps.opportunity_source (opportunity_id, path_id, source_id, external_id) values ($1, $2, 'bidprime', 'BP-0006-1')`, [opp, pathB]), /opportunity_source_external_key/);
    await assert.rejects(svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind, is_primary) values ('PTH-L-900008', $1, 'license', true)`, [opp]), /opportunity_path_primary/);
    await assert.rejects(svc(`insert into rfps.opportunity_path (public_id, opportunity_id, kind) values ('PTH-L-900006', $1, 'license')`, [opp]), /opportunity_path_public_id_key/);
    const paths = (await svc(`select count(*)::int n from rfps.opportunity_path where opportunity_id = $1 and kind = 'license'`, [opp])).rows[0].n;
    assert.equal(paths, 2);
  });

  await t.test('path public IDs are stable and immutable', async () => {
    await svc(`update rfps.opportunity_path set stage = 'proposal', label = 'Renamed path' where id = $1`, [pathA]);
    assert.equal((await svc(`select public_id from rfps.opportunity_path where id = $1`, [pathA])).rows[0].public_id, 'PTH-L-900006');
    await assert.rejects(svc(`update rfps.opportunity_path set public_id = 'PTH-L-999999' where id = $1`, [pathA]), /public_id is immutable/);
    await assert.rejects(svc(`update rfps.opportunity set public_id = 'OPP-L-999999' where id = $1`, [opp]), /public_id is immutable/);
  });

  await t.test('soft deletion requires a reason and hides the row and its children', async () => {
    await assert.rejects(svc(`update rfps.opportunity_path set deleted_at = now() where id = $1`, [pathB]), /opportunity_path_delete_chk/);
    await svc(`update rfps.opportunity_path set deleted_at = now(), deleted_reason = 'synthetic path deletion' where id = $1`, [pathB]);
    const ownerAfterPath = await asUser('george@gjh-inc.com', `select (select count(*)::int from rfps.opportunity_path where id = $1) path_count,
      (select count(*)::int from rfps.opportunity where id = $2) opp_count`, [pathB, opp]);
    assert.deepEqual(ownerAfterPath.rows[0], { path_count: 0, opp_count: 1 });

    await svc(`update rfps.opportunity set deleted_at = now(), deleted_reason = 'synthetic opportunity deletion' where id = $1`, [opp]);
    const owner = await asUser('george@gjh-inc.com', `select
      (select count(*)::int from rfps.opportunity where id = $1) opp_count,
      (select count(*)::int from rfps.opportunity_alias where opportunity_id = $1) alias_count,
      (select count(*)::int from rfps.opportunity_path where opportunity_id = $1) path_count,
      (select count(*)::int from rfps.opportunity_source where opportunity_id = $1) source_count`, [opp]);
    assert.deepEqual(owner.rows[0], { opp_count: 0, alias_count: 0, path_count: 0, source_count: 0 });
    const service = await svc(`select
      (select count(*)::int from rfps.opportunity where id = $1) opp_count,
      (select count(*)::int from rfps.opportunity_alias where opportunity_id = $1) alias_count,
      (select count(*)::int from rfps.opportunity_path where opportunity_id = $1) path_count,
      (select count(*)::int from rfps.opportunity_source where opportunity_id = $1) source_count`, [opp]);
    assert.deepEqual(service.rows[0], { opp_count: 1, alias_count: 1, path_count: 2, source_count: 1 });
  });

  await t.test('anon and strangers are blocked; allowlisted users read; writes stay with service_role', async () => {
    const visible = (await svc(`insert into rfps.opportunity (track, title) values ('project', 'Visible access test') returning id`)).rows[0].id;
    await svc(`insert into rfps.opportunity_path (opportunity_id, kind, label, is_primary) values ($1, 'project', 'Visible path', true)`, [visible]);
    await assert.rejects(asRole('anon', {}, () => db.query(`select * from rfps.opportunity`)));
    const stranger = await asUser('someone@example.test', `select
      (select count(*)::int from rfps.opportunity) opportunity_count,
      (select count(*)::int from rfps.opportunity_path) path_count,
      (select count(*)::int from rfps.opportunity_alias) alias_count,
      (select count(*)::int from rfps.opportunity_source) source_count`);
    assert.deepEqual(stranger.rows[0], { opportunity_count: 0, path_count: 0, alias_count: 0, source_count: 0 });
    const george = await asUser('george@gjh-inc.com', `select count(*)::int n from rfps.opportunity_path where opportunity_id = $1`, [visible]);
    assert.equal(george.rows[0].n, 1);
    await assert.rejects(asUser('george@gjh-inc.com', `insert into rfps.opportunity (track, title) values ('license', 'blocked')`));
    await assert.rejects(asUser('george@gjh-inc.com', `update rfps.opportunity set title = 'blocked' where id = $1`, [visible]));
    await assert.rejects(asUser('george@gjh-inc.com', `delete from rfps.opportunity_path where opportunity_id = $1`, [visible]));
  });
});
