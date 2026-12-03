#!/usr/bin/env node
// Local pipeline run: store (JSON today) + raw messages in data/inbox/messages -> updated store, ChangeLog, digest, ClickUp plan, xlsx.
// Usage: node scripts/run-local.mjs [--reseed] [--no-xlsx]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ROOT, loadRegistry, validateRegistry } from '../lib/registry.mjs';
import { loadCore } from '../lib/core.mjs';
import { storeFromEnv } from '../lib/sinks/index.mjs';
import { clickupPlan } from '../lib/sinks/clickup_plan.mjs';
import { digestHtml } from '../lib/sinks/digest.mjs';

const args = new Set(process.argv.slice(2));
const R = loadRegistry();
const errs = validateRegistry(R); if (errs.length) { console.error('registry invalid:\n' + errs.join('\n')); process.exit(1); }
const core = loadCore(R);
const store = storeFromEnv(ROOT);
let license = args.has('--reseed') ? null : await store.load('license');
let project = args.has('--reseed') ? null : await store.load('project');
let reclassify = false;
if (args.has('--reseed')) { const f = path.join(ROOT, 'data/store/changelog.json'); if (fs.existsSync(f)) fs.unlinkSync(f); }
if (!license) {   // first run: optional private seed in data/seed/license.json (gitignored); otherwise start empty
  const seedFile = path.join(ROOT, 'data/seed/license.json');
  license = fs.existsSync(seedFile) ? JSON.parse(fs.readFileSync(seedFile, 'utf8')).map((r) => ({ ...r, Track: 'license' })) : []; project = []; reclassify = true;
}
const msgDir = path.join(ROOT, 'data/inbox/messages');
const messages = fs.existsSync(msgDir) ? fs.readdirSync(msgDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(msgDir, f), 'utf8'))) : [];
const now = new Date().toISOString();
const res = core.runPipeline({ existing: { license, project: project || [] }, messages, now, reclassify, keepPast: true });
const rows = { license: res.rows.license.map(core.toSheetRow), project: res.rows.project.map(core.toSheetRow) };
await store.saveAll('license', rows.license); await store.saveAll('project', rows.project); await store.appendChanges(res.changes);
const outDir = path.join(ROOT, 'data/out'); fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'run_report.json'), JSON.stringify({ now, store: store.describe(), messages: messages.length, created: res.created, touched: res.touched, changes: res.changes, dropped: res.dropped, unrouted: res.unrouted, errors: res.errors }, null, 1));
fs.writeFileSync(path.join(outDir, 'clickup_plan.json'), JSON.stringify(clickupPlan(R, rows), null, 1));
fs.writeFileSync(path.join(outDir, 'digest.html'), digestHtml(R, { ...res, rows }));
const open = (t) => rows[t].filter((r) => !R.tracks[t].closed_statuses.includes(r.Status)).length;
console.log(`messages=${messages.length} license=${rows.license.length} (open ${open('license')}) project=${rows.project.length} (open ${open('project')}) created=${res.created.license.length}+${res.created.project.length} changes=${res.changes.length} dropped=${res.dropped.length} unrouted=${res.unrouted.length} errors=${res.errors.length}`);
if (!args.has('--no-xlsx')) execFileSync('python3', [path.join(ROOT, 'scripts/export_xlsx.py')], { stdio: 'inherit' });
