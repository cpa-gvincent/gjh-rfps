#!/usr/bin/env node
// Registered PlanetBids vendor portals (TSV: name, portal_id, url, registered yes|unknown, has_bid_pin true|false) -> sources/portals/<id>.json + delta apply SQL.
// ONE PlanetBids login (credential NAME vault:planetbids-reqsgjh, pipeline.json portal_identity.platform_credentials.planetbids) is registered on every portal.
// The bid list (bo-search) is public; the login is needed for documents, addenda and prospective-bidder lists. The TSV carries NO passwords or PINs: has_bid_pin is a boolean only.
// Usage: node scripts/import-planetbids.mjs [--in TSV] [--report-dir DIR] [--sql-out FILE] [--recheck] [--no-check]
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, loadRegistry } from '../lib/registry.mjs';
import { checkMany } from '../lib/monitor/check.mjs';
import { parseCsv } from '../lib/monitor/sites.mjs';

const argv = process.argv.slice(2); const has = (f) => argv.includes(f); const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 ? argv[i + 1] : d; };
const REPORT = path.resolve(val('--report-dir', '/workspace/gjh-rfps-arch'));
const IN = path.resolve(val('--in', path.join(REPORT, 'site_sheets', 'planetbids_registered.tsv')));
const SQL_OUT = path.resolve(val('--sql-out', path.join(REPORT, 'apply_06_planetbids.sql')));
const OUT_DIR = path.join(ROOT, 'sources', 'portals');
const R = loadRegistry(); const pi = R.pipeline.portal_identity; const cred = pi.platform_credentials.planetbids; const mon = R.pipeline.site_monitor || {};
const SECRETISH = /pin\s*:|password|passwd/i;

const [head, ...body] = parseCsv(fs.readFileSync(IN, 'utf8'), '\t'); const h = head.map((x) => x.trim().toLowerCase());
const col = (n) => { const i = h.indexOf(n); if (i < 0) throw new Error('tsv needs column ' + n); return i; };
const [iN, iP, iU, iR, iB] = ['name', 'portal_id', 'url', 'registered', 'has_bid_pin'].map(col);
if (h.length > 5) throw new Error('unexpected extra columns in ' + IN + ' (the list must not carry secrets)');
const seen = new Map(); const dupes = []; const portals = [];
for (const r of body) {
  const portalId = (r[iP] || '').trim(); if (!/^\d{3,6}$/.test(portalId)) throw new Error('bad portal id ' + portalId);
  const joined = r.join(' '); if (SECRETISH.test(joined) || !/^(true|false)$/.test((r[iB] || '').trim()) || !/^(yes|unknown)$/.test((r[iR] || '').trim())) throw new Error('refusing row ' + portalId + ': unexpected content');
  if (seen.has(portalId)) { dupes.push(portalId); continue; }
  const rec = { name: r[iN].trim(), portalId, url: `https://vendors.planetbids.com/portal/${portalId}/bo/bo-search`, loginUrl: `https://vendors.planetbids.com/portal/${portalId}/portal-home`, registered: r[iR].trim(), hasPin: r[iB].trim() === 'true' };
  if (r[iU].trim() !== rec.url) throw new Error('url mismatch for ' + portalId); seen.set(portalId, rec); portals.push(rec);
}
const LEVEL = (n) => (/(university|college|school district|community college|high school)/i.test(n) ? 'Education' : /(water|port of|housing authority|district)/i.test(n) ? 'Special district / authority' : 'Municipal');
for (const p of portals) { p.id = `site_planetbids_${p.portalId}`; p.level = LEVEL(p.name); p.owner = p.name.replace(/,\s*CA.*$/, '').replace(/\s*\(.*\)$/, ''); }

// polite health check of the PUBLIC bid list (one GET each, robots.txt respected, ~2 s apart on this single host); HTTP 200 = working (JS app)
const cacheFile = path.join(REPORT, 'planetbids_checks.json'); const cached = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')) : {}; let checks = {}; let fresh = 0;
if (has('--no-check')) checks = cached;
else {
  const ok = (c) => c && !has('--recheck') && Date.now() - Date.parse(c.checked_at) < 24 * 3600 * 1000 && c.url === `https://vendors.planetbids.com/portal/${c.id.replace('site_planetbids_', '')}/bo/bo-search`;
  for (const p of portals) if (ok(cached[p.id])) checks[p.id] = cached[p.id];
  const todo = portals.filter((p) => !checks[p.id]);
  const res = await checkMany(todo.map((p) => ({ id: p.id, url: p.url })), { concurrency: 1, hostDelayMs: mon.host_delay_ms || 2000, timeoutMs: mon.timeout_ms || 15000 });
  for (const r of res) checks[r.id] = r; fresh = res.length; fs.writeFileSync(cacheFile, JSON.stringify({ ...cached, ...checks }, null, 1));
}
for (const p of portals) {
  const c = checks[p.id]; if (!c) throw new Error('no check for ' + p.id);
  if (c.http_status === 200 && (c.health === 'broken' || c.health === 'redirected')) { c.note = `was ${c.health}: ${c.reason}`; c.health = 'working'; c.reason = 'PlanetBids is a JS app: HTTP 200 on the public bid list = working'; }
  c.fingerprint = null;   // the HTML is an app shell: a content fingerprint would never change, so only health is monitored
  p.check = c;
}

const build = (p) => {
  const c = p.check; const usable = c.health === 'working';
  return { schema: 'gjh.source.v1', id: p.id, name: `PlanetBids — ${p.name}`.slice(0, 160), type: 'scrape', enabled: usable, track: 'license', partner: null, category: p.level, priority: 3, intake: 'site_monitor', parser: 'none', url: p.url,
    generated_by: 'scripts/import-planetbids.mjs',
    site: { owner: p.owner, jurisdiction: { state: 'CA', level: p.level, basis: 'planetbids registered list' }, platform: 'planetbids', platform_name: 'PlanetBids', original_url: p.url, kind: 'bid_listing', portal_id: p.portalId,
      access: 'login_required', access_basis: 'bid list is public; login needed for documents, addenda and prospective-bidder lists', registration_required: true, registration_urls: [p.loginUrl],
      registered: p.registered, has_bid_pin: p.hasPin, alerts: { notify_url: null, rss_url: null, email_alerts_available: true } },
    auth: { method: 'form', credential_ref: cred.credential_ref, login_url: p.loginUrl, mfa: false },
    fetch: { mode: 'page', search_urls: [p.url], rate_limit: { per_minute: 1 }, monitor: { fingerprint: false, health: true } },
    terms: { tos_url: null, automation: c.health === 'robots_disallowed' ? 'prohibited' : 'unknown', reviewed_on: '', notes: 'Public bid list health is one polite GET per day. Alerts arrive by email (planetbids parser). Logging in is not enabled until terms are reviewed; the bid PIN is never stored (has_bid_pin is a flag only).' },
    monitor: { health: c.health, reason: c.reason, http_status: c.http_status, final_url: c.final_url, checked_at: c.checked_at, fingerprint: null } };
};
const built = portals.map((p) => ({ p, src: build(p) }));
fs.mkdirSync(OUT_DIR, { recursive: true }); for (const f of fs.readdirSync(OUT_DIR)) if (f.endsWith('.json')) fs.unlinkSync(path.join(OUT_DIR, f));
for (const { src } of built) fs.writeFileSync(path.join(OUT_DIR, src.id + '.json'), JSON.stringify(src, null, 2) + '\n');

const dropEmpty = (_, v) => (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || v === false ? undefined : v);
const toRow = ({ p, src }) => { const c = p.check; return { id: src.id, name: src.name, url: src.url, platform: 'planetbids', owner: p.owner, state: 'CA', level: p.level, access: 'login_required', registration_required: true, registration_url: p.loginUrl,
  credential_ref: cred.credential_ref, enabled: src.enabled, health: c.health, health_reason: c.reason, http_status: c.http_status ?? null, final_url: c.final_url || null, checked_at: c.checked_at, fingerprint: null, terms_automation: src.terms.automation,
  config: JSON.parse(JSON.stringify({ schema: src.schema, id: src.id, category: src.category, site: { ...src.site, original_url: undefined, access_basis: undefined }, auth: src.auth, fetch: { mode: 'page' }, terms: { automation: src.terms.automation } }, dropEmpty)) }; };
const rows = built.map(toRow); const payload = JSON.stringify(rows); if (payload.includes('$j$')) throw new Error('dollar-quote tag in payload');
if (SECRETISH.test(payload)) throw new Error('secret-looking text in payload');
const n = (f) => rows.filter(f).length;
fs.writeFileSync(SQL_OUT, `-- ${path.basename(SQL_OUT)}
-- ${rows.length} registered PlanetBids vendor portals -> rfps.sources (type scrape, platform planetbids, state CA). Paste into the Supabase SQL editor for project gjhtest AFTER apply_01..05.
-- NO schema change (registered / has_bid_pin live in config.site; migration 0004 columns are used as-is). Writes rfps.sources only; idempotent (upsert by id site_planetbids_<portalId>).
-- ${n((r) => r.enabled)} enabled (public bid list answers HTTP 200); ${n((r) => !r.enabled)} disabled. Every row references ONE credential NAME: ${cred.credential_ref} (same PlanetBids vendor login on all portals).
-- Contains NO passwords, PINs or tokens: bid PINs are a boolean flag (has_bid_pin) only.
begin;

select rfps.upsert_sites($j$${payload}$j$::jsonb);

notify pgrst, 'reload schema';
commit;
`);
const count = (a, f) => a.reduce((m, x) => ((m[f(x)] = (m[f(x)] || 0) + 1), m), {});
console.log(JSON.stringify({ portals: portals.length, duplicates_in_tsv: dupes.length, freshly_checked: fresh, health: count(portals, (p) => p.check.health), http: count(portals, (p) => p.check.http_status), enabled: n((r) => r.enabled),
  registered_unknown: portals.filter((p) => p.registered !== 'yes').map((p) => p.portalId), with_bid_pin: portals.filter((p) => p.hasPin).length, overridden_to_working: portals.filter((p) => p.check.note).map((p) => `${p.portalId}: ${p.check.note}`), bytes: fs.statSync(SQL_OUT).size }, null, 1));
