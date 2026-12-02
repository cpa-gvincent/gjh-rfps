#!/usr/bin/env node
// Re-runnable importer: spreadsheet CSV exports of procurement websites -> normalized + deduped site records -> polite health checks ->
//   sources/sites/<id>.json (gjh.source.v1; working + redirected are enabled, blocked ones are disabled candidates, broken ones are report-only)
//   <report-dir>/sites_report.{md,json}, <report-dir>/site_checks.json (cache), <sql-out> (apply_04_sources.sql).
// Usage: node scripts/import-site-sheets.mjs [--in DIR_OR_CSV ...] [--report-dir DIR] [--sql-out FILE] [--no-check] [--limit N]
//   --no-check  reuse <report-dir>/site_checks.json instead of touching the network   --limit N  check only the first N sites (testing)
// Credentials: none are read or written. Sites that need a login reference ONE shared name (config/pipeline.json portal_identity.credential_ref).
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadRegistry } from '../lib/registry.mjs';
import { rowsFromCsv, normalizeRows, applyOverrides, buildSiteSource, detectPlatform } from '../lib/monitor/sites.mjs';
import { checkMany } from '../lib/monitor/check.mjs';

const argv = process.argv.slice(2); const has = (f) => argv.includes(f);
const vals = (f) => argv.flatMap((a, i) => (a === f ? [argv[i + 1]] : []));
const REPORT = path.resolve(vals('--report-dir')[0] || '/workspace/gjh-rfps-arch'); const IN = vals('--in').length ? vals('--in') : [path.join(REPORT, 'site_sheets')];
const SQL_OUT = path.resolve(vals('--sql-out')[0] || path.join(REPORT, 'apply_04_sources.sql')); const OUT_DIR = path.join(ROOT, 'sources', 'sites');
const R = loadRegistry(); const identity = R.pipeline.portal_identity; const mon = R.pipeline.site_monitor || {};
const overrides = JSON.parse(fs.readFileSync(path.join(ROOT, 'config', 'site_overrides.json'), 'utf8')); delete overrides._comment;

// 1) read every CSV (one file per sheet tab)
const files = IN.flatMap((p) => (fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.csv')).map((f) => path.join(p, f)) : [p])).sort();
const rows = []; const perSheet = {};
for (const f of files) { const rs = rowsFromCsv(fs.readFileSync(f, 'utf8')); perSheet[path.basename(f)] = rs.length; for (const r of rs) rows.push({ ...r, sheet: path.basename(f).split('.')[0].slice(0, 8) }); }
// 2) normalize + dedupe (also against sources/*.json hosts)
const existingHosts = {};
for (const s of R.sources) for (const u of [s.url, s.request && s.request.url, s.request && s.request.url_template]) { const m = u && String(u).match(/https?:\/\/([^/\s)]+)/); if (m && !m[1].includes('{')) existingHosts[m[1].toLowerCase().replace(/^www\./, '')] = s.id; }
const norm = normalizeRows(rows, { existingHosts });
for (const s of norm.sites) applyOverrides(s, overrides);
let sites = norm.sites; if (vals('--limit')[0]) sites = sites.slice(0, +vals('--limit')[0]);

// 3) health checks
const cacheFile = path.join(REPORT, 'site_checks.json'); let checks = {};
if (has('--no-check')) checks = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
else {
  let done = 0;
  const res = await checkMany(sites.map((s) => ({ id: s.id, url: s.canonical.https })), { concurrency: mon.concurrency || 4, hostDelayMs: mon.host_delay_ms || 2000, timeoutMs: mon.timeout_ms || 15000,
    onResult: () => { if (++done % 25 === 0) console.error(`checked ${done}/${sites.length}`); } });
  for (const r of res) checks[r.id] = r;
  fs.mkdirSync(REPORT, { recursive: true }); fs.writeFileSync(cacheFile, JSON.stringify(checks, null, 1));
}

// 4) write sources/sites + report
fs.mkdirSync(OUT_DIR, { recursive: true });
for (const f of fs.readdirSync(OUT_DIR)) if (f.endsWith('.json')) fs.unlinkSync(path.join(OUT_DIR, f));   // fully regenerated; broken sites drop out
const built = []; const bucket = { working: [], redirected: [], broken: [], needs_browser_check: [], robots_disallowed: [] };
for (const rec of sites) {
  const c = checks[rec.id]; if (!c) continue;
  { const fp = c.final_url && detectPlatform(c.final_url); if (fp && fp.id !== rec.platform) { rec.platform = fp.id; rec.platform_name = fp.name; } }   // redirected onto a known portal
  bucket[c.health].push({ rec, c });
  if (c.health === 'broken') continue;
  const src = buildSiteSource(rec, c, identity, { sheet: rec.sheet });
  fs.writeFileSync(path.join(OUT_DIR, rec.id + '.json'), JSON.stringify(src, null, 2) + '\n'); built.push({ rec, c, src });
}
const count = (a, f) => a.reduce((m, x) => ((m[f(x)] = (m[f(x)] || 0) + 1), m), {});
const platCount = count(built, (x) => x.src.site.platform_name); const stateCount = count(built, (x) => x.src.site.jurisdiction.state || 'unknown');
const linked = count(built.flatMap((x) => x.src.site.portals_linked.map((p) => ({ p }))), (x) => x.p); const cms = count(built, (x) => x.src.site.cms || 'other');
const access = count(built, (x) => x.src.site.access);
const totals = { rows: rows.length, files: perSheet, unique_sites: norm.sites.length + norm.excluded.length + norm.existing.length, duplicates_removed: norm.duplicates.length, invalid_urls: norm.invalid.length,
  excluded_not_listing: norm.excluded.length, already_in_sources: norm.existing.length, checked: Object.keys(checks).length, working: bucket.working.length, redirected: bucket.redirected.length, broken: bucket.broken.length,
  needs_browser_check: bucket.needs_browser_check.length, robots_disallowed: bucket.robots_disallowed.length, active_sources_written: built.filter((x) => x.src.enabled).length, access, listing_on_portal_host: built.filter((x) => x.src.site.platform).length, cross_host_redirects: built.filter((x) => x.src.site.cross_host_redirect).length, email_alert_pages: built.filter((x) => x.src.site.alerts.email_alerts_available).length, rss_feeds: built.filter((x) => x.src.site.alerts.rss_url).length };
const L = [`# Site sheets import report`, '', `Generated ${new Date().toLocaleString('en-US', { timeZone: 'America/Chicago' })} CT. Files: ${Object.entries(perSheet).map(([k, v]) => `${k} (${v} rows)`).join(', ')}.`, '',
  '| metric | count |', '|---|---|', ...Object.entries(totals).filter(([, v]) => typeof v === 'number').map(([k, v]) => `| ${k} | ${v} |`), '',
  `Access (written sources): ${Object.entries(access).map(([k, v]) => `${k} ${v}`).join(', ')}`, '', '## Platforms', '', ...Object.entries(platCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`), '',
  '## Portals linked from agency pages (bids published/registered there)', '', ...Object.entries(linked).sort((a, b) => b[1] - a[1]).map(([k, v]) => `- ${k}: ${v}`), '', `CMS: ${Object.entries(cms).map(([k, v]) => `${k} ${v}`).join(', ')}`, '',
  '## States', '', Object.entries(stateCount).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', '), '',
  `## Broken (${bucket.broken.length}) — report only, not active`, '', ...bucket.broken.map(({ rec, c }) => `- ${rec.name.slice(0, 70)} — ${rec.url} — ${c.reason}`), '',
  `## Needs browser check (${bucket.needs_browser_check.length}) — kept as disabled candidates`, '', ...bucket.needs_browser_check.map(({ rec, c }) => `- ${rec.name.slice(0, 70)} — ${rec.url} — ${c.reason}`), '',
  `## robots.txt disallows (${bucket.robots_disallowed.length}) — disabled, terms=prohibited`, '', ...bucket.robots_disallowed.map(({ rec }) => `- ${rec.name.slice(0, 70)} — ${rec.url}`), '',
  `## Redirected (${bucket.redirected.length}) — active, URL updated`, '', ...bucket.redirected.map(({ rec, c }) => `- ${rec.url} → ${c.final_url}`), '',
  `## Review: redirected to a different site (${built.filter((x) => x.src.site.cross_host_redirect).length})`, '', ...built.filter((x) => x.src.site.cross_host_redirect).map((x) => `- ${x.rec.url} → ${x.src.url}`), '',
  `## Excluded (not bid listings)`, '', ...norm.excluded.map((e) => `- ${e.url} — ${e.reason}`), '', `## Already covered by existing sources/`, '', ...norm.existing.map((e) => `- ${e.url} → ${e.existing_source}`), '',
  `## Need a vendor registration under ${identity.email} (${built.filter((x) => x.src.site.registration_required).length})`, '',
  ...built.filter((x) => x.src.site.registration_required).map((x) => `- ${x.src.name.slice(0, 60)} (${x.src.site.platform_name}${x.src.site.portals_linked.length ? ' + ' + x.src.site.portals_linked.join(',') : ''}) — ${x.src.url} — ${x.src.site.access_basis} — register: ${x.src.site.registration_urls[0] || x.src.url}`), ''];
fs.writeFileSync(path.join(REPORT, 'sites_report.md'), L.join('\n'));
fs.writeFileSync(path.join(REPORT, 'sites_report.json'), JSON.stringify({ totals, broken: bucket.broken.map(({ rec, c }) => ({ name: rec.name, url: rec.url, reason: c.reason, status: c.http_status })), needs_browser_check: bucket.needs_browser_check.map(({ rec }) => rec.url) }, null, 1));

// 5) apply_04 SQL (migration 0004 + idempotent upsert; broken sites only update rows that already exist)
const toRow = ({ rec, c, src }) => ({ id: src.id, name: src.name, url: src.url, platform: src.site.platform, owner: src.site.owner, state: src.site.jurisdiction.state, level: src.site.jurisdiction.level, access: src.site.access,
  registration_required: src.site.registration_required, registration_url: src.site.registration_urls[0] || null, credential_ref: src.auth.credential_ref || null, enabled: src.enabled, health: c.health, health_reason: c.reason,
  http_status: c.http_status ?? null, final_url: c.final_url || null, checked_at: c.checked_at, fingerprint: c.fingerprint || null, terms_automation: src.terms.automation,
  config: { schema: src.schema, id: src.id, category: src.category, site: { ...src.site, original_url: undefined, source_sheet: undefined, same_host_count: undefined, access_basis: undefined }, auth: src.auth, fetch: { mode: 'page' }, terms: { automation: src.terms.automation } } });   // compact: health/url live in columns
const brokenRows = bucket.broken.map(({ rec, c }) => ({ id: rec.id, name: rec.name.slice(0, 160), url: rec.canonical.https, health: 'broken', health_reason: c.reason, http_status: c.http_status ?? null, final_url: null, checked_at: c.checked_at, enabled: false, config: {} }));
const dropEmpty = (_, v) => (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || v === false ? undefined : v);
const payload = JSON.stringify([...built.map(toRow), ...brokenRows].map((r) => ({ ...r, config: JSON.parse(JSON.stringify(r.config, dropEmpty)) })), (k, v) => (v === undefined ? undefined : v)); if (payload.includes('$j$')) throw new Error('payload contains the dollar-quote tag');
const mig = fs.readFileSync(path.join(ROOT, 'supabase/migrations/0004_source_sites.sql'), 'utf8');
fs.writeFileSync(SQL_OUT, `-- apply_04_sources.sql
-- Paste into the Supabase SQL editor for project gjhtest (ocfumwfeqccdwoawqlmg) AFTER apply_01..03.
-- ADDITIVE ONLY (schema rfps): adds health/URL/fingerprint/credential_ref columns to rfps.sources (migration 0004), then upserts ${built.length} website sources
-- (${totals.active_sources_written} enabled = working/redirected; ${bucket.needs_browser_check.length + bucket.robots_disallowed.length} disabled candidates) and records ${brokenRows.length} broken sites ONLY if they already exist.
-- Contains NO credentials: credential_ref is the name "${identity.credential_ref}". Safe to re-run.
begin;

${mig}

select rfps.upsert_sites($j$${payload}$j$::jsonb);

notify pgrst, 'reload schema';
commit;
`);
console.log(JSON.stringify(totals, null, 1)); console.log('platforms', platCount, 'linked', linked, 'cms', cms);
