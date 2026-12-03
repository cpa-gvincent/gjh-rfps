#!/usr/bin/env node
// Daily delta (GitHub Actions: .github/workflows/daily-delta.yml). Secrets only from the environment (GitHub Actions secrets).
// Usage: node scripts/run-delta.mjs [--dry-run] [--only key1,key2] [--local] [--messages dir]
//   --dry-run   fetch mail (read-only), compute delta, write nothing, spend no SAM.gov budget
//   --no-sites  skip the website health/fingerprint monitor (--site-limit N checks only N sites)
//   --local     use data/store + data/state (JSON) instead of Supabase
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadRegistry, validateRegistry } from '../lib/registry.mjs';
import { loadCore } from '../lib/core.mjs';
import { JsonFileStore, SupabaseStore } from '../lib/sinks/index.mjs';
import { LocalState, SupabaseState } from '../lib/delta/state.mjs';
import { runDelta } from '../lib/delta/run.mjs';

const argv = process.argv.slice(2); const has = (f) => argv.includes(f); const val = (f) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : null; };
const R = loadRegistry(); const errs = validateRegistry(R);
if (errs.length) { console.error('registry invalid:\n' + errs.join('\n')); process.exit(1); }
const core = loadCore(R);
const url = process.env.SUPABASE_URL; const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY;
const local = has('--local') || !url || !key;
if (!local && /^sb_publishable_|^eyJ[^.]+\.eyJ[^.]*"role":"anon"/.test(key)) { console.error('SUPABASE_SERVICE_ROLE_KEY looks like a public key'); process.exit(1); }
if (local && !has('--local') && !has('--dry-run')) { console.error('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set; use --local or --dry-run'); process.exit(1); }
const store = local ? new JsonFileStore(path.join(ROOT, 'data', 'store')) : new SupabaseStore({ url, key });
const state = local ? new LocalState(path.join(ROOT, 'data', 'state')) : new SupabaseState({ url, key, bucket: R.pipeline.documents?.bucket || 'rfp-docs' });
const msgDir = val('--messages'); const extraMessages = msgDir ? fs.readdirSync(msgDir).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(msgDir, f), 'utf8'))) : [];
const summary = await runDelta({ registry: R, core, store, state, dryRun: has('--dry-run'), only: val('--only') ? val('--only').split(',') : null, extraMessages, sites: !has('--no-sites'), siteLimit: val('--site-limit') ? +val('--site-limit') : null,
  log: (md) => { if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n'); console.log(md); } });
fs.mkdirSync(path.join(ROOT, 'data/out'), { recursive: true });
fs.writeFileSync(path.join(ROOT, 'data/out/delta_summary.json'), JSON.stringify(summary, null, 1));
process.exit(summary.status === 'failed' ? 1 : 0);
