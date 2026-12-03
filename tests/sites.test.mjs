import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadRegistry, validateRegistry, validateSites } from '../lib/registry.mjs';
import { rowsFromCsv, canonicalUrl, normalizeRows, detectPlatform, detectState, buildSiteSource, diffCheck, scanHtml, accessFor } from '../lib/monitor/sites.mjs';
import { classifyHealth, fingerprint, parseRobots, checkSite, checkMany } from '../lib/monitor/check.mjs';
import { runSiteMonitor } from '../lib/monitor/run.mjs';
import { LocalState } from '../lib/delta/state.mjs';
import { runDelta } from '../lib/delta/run.mjs';
import { JsonFileStore } from '../lib/sinks/index.mjs';
import { loadCore } from '../lib/core.mjs';

const R = loadRegistry();
test('csv rows, canonical urls, dedupe (tracking params, www, trailing slash) and exclusions', () => {
  const rows = rowsFromCsv('name,url\n"Bids | City of Fairhope, AL",https://www.fairhopeal.gov/bids/?utm_source=x\nDup,https://fairhopeal.gov/bids\nFAR,https://www.acquisition.gov/far/subpart-14.4\n"Planet",https://vendors.planetbids.com/portal/14771/bo/bo-search\nbad,notaurl\nOpenGov,https://procurement.opengov.com/portal/x\n');
  assert.equal(rows.length, 6);
  const n = normalizeRows(rows, { existingHosts: { 'procurement.opengov.com': 'opengov' } });
  assert.equal(n.sites.length, 2); assert.equal(n.duplicates.length, 1); assert.equal(n.excluded.length, 1); assert.equal(n.invalid.length, 1); assert.equal(n.existing[0].existing_source, 'opengov');
  const f = n.sites.find((s) => s.canonical.host === 'fairhopeal.gov'); assert.equal(f.state, 'AL'); assert.equal(f.id, 'site_fairhopeal_gov');
  assert.equal(n.sites.find((s) => s.platform === 'planetbids').platform_name, 'PlanetBids');
  assert.equal(canonicalUrl('HTTP://WWW.Example.COM/A/b/#x').key, 'example.com/a/b');
});
test('state/platform detection', () => {
  assert.equal(detectState('https://www.queencreekaz.gov/x', 'Bids & RFQs | Queen Creek, AZ').state, 'AZ');
  assert.equal(detectState('https://dover.nh.gov/x', 'Current Bids').state, 'NH');
  assert.equal(detectState('https://www.shorelinewa.gov/x', 'Bids & RFPs').state, 'WA');
  assert.equal(detectPlatform('https://www.bidnetdirect.com/texas').id, 'bidnet'); assert.equal(detectPlatform('https://x.bonfirehub.com/portal').id, 'bonfire'); assert.equal(detectPlatform('https://city.gov/bids'), null);
});
test('health classification: working / redirected / broken / needs_browser_check', () => {
  const u = 'https://a.test/bids';
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: u, body: '<a href=x>bid</a>' }).health, 'working');
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: 'http://www.a.test/bids/' }).health, 'working');   // scheme/www/slash only
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: 'https://a.test/purchasing/bids' }).health, 'redirected');
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: 'https://a.test/' }).health, 'broken');            // redirected to home page
  assert.equal(classifyHealth({ url: u, status: 404, finalUrl: u }).health, 'broken');
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: u, body: '<title>Page Not Found</title>' }).health, 'broken');
  assert.equal(classifyHealth({ url: u, status: 403, finalUrl: u, body: 'Attention Required! | Cloudflare' }).health, 'needs_browser_check');
  assert.equal(classifyHealth({ url: u, status: 307, finalUrl: u }).health, 'needs_browser_check');
  assert.equal(classifyHealth({ url: u, error: 'getaddrinfo ENOTFOUND a.test' }).health, 'broken');
  assert.equal(classifyHealth({ url: u, error: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' }).health, 'needs_browser_check');
  assert.equal(classifyHealth({ url: u, status: 200, finalUrl: 'https://a.test/login?next=/bids' }).login_wall, true);
});
test('fingerprint ignores scripts, dates in footers and tracking params; changes when listings change', () => {
  const page = (extra, year) => `<html><head><script>var t=${Math.random()}</script></head><body><h1>Bids</h1><a href="/bid/123?utm_x=1">RFP 123</a>${extra}<footer>Copyright ${year} City</footer></body></html>`;
  const a = fingerprint(page('', 2026)).fingerprint, b = fingerprint(page('', 2027)).fingerprint, c = fingerprint(page('<a href="/bid/124.pdf">RFP 124</a>', 2026)).fingerprint;
  assert.equal(a, b); assert.notEqual(a, c);
});
test('robots.txt parsing: specific agent beats *, longest match wins', () => {
  const ok = parseRobots('User-agent: *\nDisallow: /private\nAllow: /private/bids\n');
  assert.equal(ok('/bids'), true); assert.equal(ok('/private/x'), false); assert.equal(ok('/private/bids/1'), true);
  assert.equal(parseRobots('User-agent: GJH-RFP-Monitor\nDisallow: /\n')('/anything'), false);
  assert.equal(parseRobots('')('/x'), true);
});
const resp = (status, body, url, ct = 'text/html') => ({ ok: status < 400, status, url, headers: { get: (k) => (k.toLowerCase() === 'content-type' ? ct : null) }, text: async () => body, body: null });
test('checkSite: honest UA, robots respected, redirect updates final_url, scan finds rss/notify/portal links', async () => {
  const seen = [];
  const f = async (url, o) => { seen.push([url, o.headers['User-Agent']]);
    if (/robots/.test(url)) return resp(200, 'User-agent: *\nDisallow: /secret', url, 'text/plain');
    return resp(200, '<link type="application/rss+xml" href="/feed.xml"><a href="/notify">Notify Me</a><a href="https://vendors.planetbids.com/portal/1/bo/bo-search">PB</a><a href="/vendor-registration">Vendor registration</a>', 'https://a.test/new/bids'); };
  const out = await checkMany([{ id: 'x', url: 'https://a.test/bids' }, { id: 'y', url: 'https://a.test/secret/p' }], { fetchImpl: f, hostDelayMs: 0 });
  const x = out.find((r) => r.id === 'x'), y = out.find((r) => r.id === 'y');
  assert.equal(x.health, 'redirected'); assert.equal(x.final_url, 'https://a.test/new/bids'); assert.equal(x.rss_url, 'https://a.test/feed.xml'); assert.equal(x.notify_url, 'https://a.test/notify'); assert.equal(x.portal_links[0].platform, 'planetbids');
  assert.equal(y.health, 'robots_disallowed'); assert.ok(seen.every(([, ua]) => /GJH-RFP-Monitor/.test(ua)));
  assert.equal(seen.filter(([u]) => /robots/.test(u)).length, 1);   // once per host
  assert.equal(accessFor({ platform: null }, x).access, 'registration_recommended');
});
test('diffCheck: URL and status changes are logged; fingerprint change is flagged, not logged', () => {
  const d = diffCheck('s1', { health: 'working', final_url: 'https://a.test/bids', fingerprint: 'aa' }, { health: 'redirected', final_url: 'https://a.test/new', fingerprint: 'bb' });
  assert.deepEqual(d.changes.map((c) => c.field), ['source.health', 'source.url']); assert.equal(d.fingerprint_changed, true);
  assert.deepEqual(diffCheck('s1', { health: 'working', final_url: 'https://a.test/bids', fingerprint: 'aa' }, { health: 'working', final_url: 'https://www.a.test/bids/', fingerprint: 'aa' }).changes, []);
  assert.deepEqual(diffCheck('s1', { health: 'redirected', final_url: 'https://a.test/new' }, { health: 'working', final_url: 'https://a.test/new' }).changes, []);   // settled after URL update
  assert.deepEqual(diffCheck('s1', undefined, { health: 'working' }).changes, []);
});

test('generated sites: valid, one credential name per platform, only working/redirected enabled, no secrets', () => {
  assert.ok(R.sites.length > 0, 'run scripts/import-site-sheets.mjs');
  assert.deepEqual(validateRegistry(R), []);
  const ref = R.pipeline.portal_identity.credential_ref; assert.equal(ref, 'vault:gjh-portals');
  const pbRef = R.pipeline.portal_identity.platform_credentials.planetbids.credential_ref; assert.equal(pbRef, 'vault:planetbids-reqsgjh');
  assert.ok(R.sites.every((s) => s.auth.method === 'none' || s.auth.credential_ref === (s.site.platform === 'planetbids' ? pbRef : ref)));
  assert.ok(R.sites.filter((s) => s.enabled).every((s) => ['working', 'redirected'].includes(s.monitor.health)));
  assert.ok(R.sites.filter((s) => !s.enabled).every((s) => ['needs_browser_check', 'robots_disallowed'].includes(s.monitor.health)), 'broken sites are report-only');
  assert.ok(R.sites.every((s) => s.fetch.mode === 'page' && s.terms.automation !== 'allowed'));
  const bad = { ...R, sites: [{ ...R.sites[0], auth: { method: 'form', credential_ref: 'vault:other login' } }] };
  assert.ok(validateSites(bad).some((e) => /must use the credential/.test(e)));
  const pb = R.sites.find((s) => s.site.platform === 'planetbids'); assert.ok(pb);
  assert.ok(validateSites({ ...R, sites: [{ ...pb, auth: { ...pb.auth, credential_ref: ref } }] }).some((e) => /must use the credential vault:planetbids-reqsgjh/.test(e)), 'PlanetBids portals must use their own credential name');
  assert.ok(validateSites({ ...R, sites: [{ ...R.sites[0], enabled: true, monitor: { health: 'broken' } }] }).some((e) => /only working/.test(e)));
});
test('buildSiteSource: login sites use the platform credential_ref; blocked sites disabled; redirect updates url', () => {
  const rec = { id: 'site_a_test', name: 'Bids', url: 'https://a.test/bids', canonical: canonicalUrl('https://a.test/bids'), platform: 'planetbids', platform_name: 'PlanetBids', same_host_count: 1, state: 'CA', category: 'Municipal' };
  const id = R.pipeline.portal_identity;
  const ok = buildSiteSource(rec, { health: 'redirected', final_url: 'https://a.test/new', portal_links: [] }, id);
  assert.equal(ok.url, 'https://a.test/new'); assert.equal(ok.enabled, true); assert.equal(ok.auth.credential_ref, 'vault:planetbids-reqsgjh'); assert.equal(ok.site.access, 'registration_recommended');
  const blocked = buildSiteSource({ ...rec, platform: null, platform_name: 'Agency website' }, { health: 'needs_browser_check' }, id);
  assert.equal(blocked.enabled, false); assert.equal(blocked.auth.method, 'none');
});

function mkEnv() { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mon-')); return { state: new LocalState(path.join(dir, 's')), store: new JsonFileStore(path.join(dir, 'st')) }; }
test('daily delta runs the site monitor: logs URL/status changes, stores health + fingerprint, dry-run writes nothing', async () => {
  const sites = [{ id: 'site_a', type: 'scrape', enabled: true, url: 'https://a.test/bids', monitor: { health: 'working', final_url: 'https://a.test/bids', fingerprint: 'old' } },
    { id: 'site_b', type: 'scrape', enabled: true, url: 'https://b.test/bids', monitor: { health: 'working', final_url: 'https://b.test/bids', fingerprint: 'same' } }];
  const registry = { ...R, mailboxes: [], sources: [], sites };
  const checker = async (items) => items.map((i) => (i.id === 'site_a' ? { id: 'site_a', health: 'redirected', reason: 'moved', http_status: 200, final_url: 'https://a.test/purchasing', fingerprint: 'new', checked_at: '2026-12-03T12:00:00Z' }
    : { id: 'site_b', health: 'broken', reason: 'HTTP 404', http_status: 404, fingerprint: null, checked_at: '2026-12-03T12:00:00Z' }));
  const core = loadCore(registry);
  const dry = mkEnv(); const d = await runDelta({ registry, core, ...dry, env: {}, dryRun: true, siteChecker: checker });
  assert.equal(d.sites.checked, 2); assert.equal(d.sites.url_changed, 1); assert.equal(d.sites.fingerprint_changed, 1); assert.ok(!fs.existsSync(path.join(dry.state.dir, 'site_health.json')));
  const live = mkEnv(); const s = await runDelta({ registry, core, ...live, env: {}, siteChecker: checker });
  assert.deepEqual(s.sites.changes.map((c) => `${c.id}:${c.field}:${c.new_value}`).sort(), ['site_a:source.health:redirected', 'site_a:source.url:https://a.test/purchasing', 'site_b:source.health:broken']);
  const h = await live.state.getSourceHealth(); assert.equal(h.site_a.url, 'https://a.test/purchasing'); assert.equal(h.site_a.fingerprint, 'new'); assert.equal(h.site_b.health, 'broken');
  assert.equal(JSON.parse(fs.readFileSync(path.join(live.state.dir, 'site_changes.json'), 'utf8')).length, 3);
  // second day, nothing changed -> no new change rows
  const s2 = await runDelta({ registry, core, ...live, env: {}, siteChecker: checker });
  assert.equal(s2.sites.changes.length, 0);
});

test('TSV sheets parse like CSV; exclusion rules reject non-listing pages with a reason', async () => {
  const { excludeReason, agencyKey, pickBestPerAgency } = await import('../lib/monitor/sites.mjs');
  const rows = rowsFromCsv('name\turl\nBids, RFPs\thttps://a.test/bids\t\n\nB\thttps://b.test/rfps\t');
  assert.equal(rows.length, 2); assert.equal(rows[0].name, 'Bids, RFPs'); assert.equal(rows[1].url, 'https://b.test/rfps');
  const ex = (name, url) => (excludeReason(url, name) || '').split(':')[0];
  assert.equal(ex('FAR', 'https://www.acquisition.gov/far/subpart-14.2'), 'far_regulation');
  assert.equal(ex('x', 'https://x.test/files/rfp.pdf'), 'pdf_document');
  assert.equal(ex('Responses to RFP Questions', 'https://x.test/rfp-q-a-final'), 'qa_response');
  assert.equal(ex('Closed Bids | City', 'https://x.test/closedbids'), 'archive_page');
  assert.equal(ex('Bids Prior to February 2025', 'https://x.test/489/Bids-Prior-to-February-2025'), 'archive_page');
  assert.equal(ex('Awarded Bids', 'https://x.test/dot/awarded-bids'), 'archive_page');
  assert.equal(ex('Previous Bids & RFPs', 'https://x.test/481/Previous-Bids-RFPs'), 'archive_page');
  assert.equal(ex('How to build an RFP', 'https://x.test/how-to-build-a-request-for-proposal-rfp/'), 'how_to_guide');
  assert.equal(ex('NIH', 'https://grants.nih.gov/grants/guide/notice-files/NOT-AI-01-024.html'), 'grant_notice');
  assert.equal(ex('BIDs - SBS', 'https://www.nyc.gov/site/sbs/neighborhoods/bids.page'), 'nyc_sbs_bid');
  assert.equal(ex('Explore Bid and RFP', 'https://www.ny.gov/events/dasny-bid-and-rfp-opportunities'), 'event_page');
  assert.equal(ex('Bid', 'https://x.test/bids.aspx?bidID=66'), 'single_notice');
  assert.equal(ex('Bid', 'https://x.test/bid_detail_T7_R57.php'), 'single_notice');
  assert.equal(ex('Invitation for Bids - 2025 Waterline', 'https://x.test/news-and-notices/invitation-for-bids-2025/'), 'single_notice');
  for (const [n, u] of [['Open Bids', 'https://x.test/474/Open-Bids'], ['Bids & Awards', 'https://x.test/resources/bids_and_awards/index.php'], ['Invitation for Bids', 'https://x.test/WCTB/LbInvitationForBids/Index/abc?page=1'], ['Current Bids', 'https://x.test/bids/']]) assert.equal(excludeReason(u, n), null, n);
  assert.equal(agencyKey('www.shorelinewa.gov'), 'shorelinewa.gov'); assert.equal(agencyKey('cityofboston.gov'), 'boston.gov'); assert.equal(agencyKey('www.co.dodge.wi.gov'), 'dodge.wi.gov');
  // same agency, several URLs: healthy + listing-like URL wins; ids stay stable when a sibling is excluded
  const n = normalizeRows(rowsFromCsv('name,url\nBids,https://www.a.test/business/bids-rfps\nBids CIP,https://www.a.test/capital/construction-bids\nAwarded Bids,https://www.a.test/awarded-bids'));
  assert.equal(n.excluded.length, 1); assert.deepEqual(Array.from(n.sites.map((s) => s.id)).every((id) => /^site_a_test_[0-9a-f]{5}$/.test(id)), true);
  const checks = { [n.sites[0].id]: { health: 'needs_browser_check' }, [n.sites[1].id]: { health: 'working' } };
  const p = pickBestPerAgency(n.sites, checks); assert.equal(p.keep.length, 1); assert.equal(p.keep[0].id, n.sites[1].id); assert.equal(p.dropped.length, 1);
  assert.equal(pickBestPerAgency(n.sites, checks, { allowMultiple: ['a.test'] }).keep.length, 2);
  // duplicates across sheets are merged and remember both sheets
  const two = normalizeRows([{ name: 'A', url: 'https://www.q.test/bids', sheet: 's1' }, { name: 'A', url: 'https://q.test/bids/', sheet: 's2' }]);
  assert.equal(two.sites.length, 1); assert.deepEqual(Array.from(two.sites[0].sheets), ['s1', 's2']);
});
test('generated sources/sites never include an excluded or duplicate-agency URL', async () => {
  const { agencyKey } = await import('../lib/monitor/sites.mjs');
  const excl = JSON.parse(fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'config', 'site_exclusions.json'), 'utf8')).excluded;
  assert.ok(excl.length > 0 && excl.every((e) => e.reason && e.url));
  const ids = new Set(R.sites.map((s) => s.id)); for (const e of excl) assert.equal(ids.has(e.id), false, e.id + ' is excluded but still a source');
  const seen = {}; for (const s of R.sites.filter((x) => x.generated_by === 'scripts/import-site-sheets.mjs')) { const k = agencyKey(new URL(s.site.original_url).host); (seen[k] ||= []).push(s.id); }
  for (const [k, v] of Object.entries(seen)) assert.ok(v.length === 1, 'two sources for one agency ' + k + ': ' + v.join(','));
});

test('registered PlanetBids portals: one credential name, public bid list, flags only (no PINs/passwords), no duplicates', () => {
  const pb = R.sites.filter((s) => s.generated_by === 'scripts/import-planetbids.mjs');
  assert.equal(pb.length, 41); assert.equal(new Set(pb.map((s) => s.site.portal_id)).size, 41);
  for (const s of pb) {
    assert.equal(s.id, 'site_planetbids_' + s.site.portal_id); assert.equal(s.url, `https://vendors.planetbids.com/portal/${s.site.portal_id}/bo/bo-search`);
    assert.equal(s.site.platform, 'planetbids'); assert.equal(s.site.jurisdiction.state, 'CA'); assert.equal(s.site.access, 'login_required');
    assert.equal(s.auth.credential_ref, 'vault:planetbids-reqsgjh'); assert.match(s.auth.login_url, /\/portal\/\d+\/portal-home$/);
    assert.ok(['yes', 'unknown'].includes(s.site.registered)); assert.equal(typeof s.site.has_bid_pin, 'boolean');
    assert.ok(!s.enabled || s.monitor.health === 'working');
  }
  assert.equal(pb.filter((s) => s.site.has_bid_pin).length, 12); assert.deepEqual(pb.filter((s) => s.site.registered !== 'yes').map((s) => s.site.portal_id).sort(), ['41576', '48397']);
  assert.ok(!/\bPIN\s*:|password|passwd/i.test(JSON.stringify(pb)), 'no secrets in generated portal sources');
});
