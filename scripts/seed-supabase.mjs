#!/usr/bin/env node
// One-time / repeatable import of the local pipeline store into Supabase schema `rfps` (after migrations are applied by a human).
//   node scripts/seed-supabase.mjs --dry-run [--from data/store]     # no network; prints what would be sent
//   SUPABASE_URL=... SUPABASE_SERVICE_KEY=... node scripts/seed-supabase.mjs [--from /path/to/data/store]
// Reads <from>/license.json, project.json, changelog.json (JsonFileStore format). Upserts on unique_id, so re-running is safe.
// The service key is read from the environment only; never pass it as an argument or commit it.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadRegistry, validateRegistry } from '../lib/registry.mjs';
import { SupabaseStore, toDb } from '../lib/sinks/supabase_store.mjs';

const argv = process.argv.slice(2);
const dry = argv.includes('--dry-run');
const fromIdx = argv.indexOf('--from');
const from = path.resolve(fromIdx >= 0 ? argv[fromIdx + 1] : path.join(ROOT, 'data', 'store'));
const read = (f) => { const p = path.join(from, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : []; };

const R = loadRegistry();
const errs = validateRegistry(R); if (errs.length) { console.error('registry invalid:\n' + errs.join('\n')); process.exit(1); }
const data = { license: read('license.json'), project: read('project.json'), changes: read('changelog.json') };
const summary = { from, partners: Object.keys(R.partners).length, sources: R.sources.length, license: data.license.length, project: data.project.length, changes: data.changes.length };

if (dry) {
  console.log(JSON.stringify({ mode: 'dry-run', ...summary, sample_license: data.license[0] ? toDb('license', data.license[0]).unique_id : null }, null, 1));
  process.exit(0);
}
const store = new SupabaseStore();
const reg = await store.req('/rest/v1/rpc/sync_registry', { method: 'POST', body: JSON.stringify({ p_partners: Object.values(R.partners), p_sources: R.sources }) });
const lic = await store.saveAll('license', data.license);
const prj = await store.saveAll('project', data.project);
await store.appendChanges(data.changes);
console.log(JSON.stringify({ mode: 'live', store: store.describe(), ...summary, registry: reg, batches: { license: lic.length, project: prj.length } }, null, 1));
