// lib/monitor/sites.mjs — pure helpers to turn a spreadsheet of website rows into normalized site records (no network).
import crypto from 'node:crypto';

export const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia' };
const NAME_TO_ABBR = Object.fromEntries(Object.entries(STATES).map(([a, n]) => [n.toLowerCase(), a]));

// registration_model: what the platform asks of a vendor. 'account' = free vendor account needed for documents/alerts (or bid submission).
export const PLATFORMS = [
  { id: 'planetbids', name: 'PlanetBids', host: /(^|\.)planetbids\.com$/, registration: 'https://vendors.planetbids.com/', registration_model: 'account_per_agency' },
  { id: 'bidnet', name: 'BidNet Direct', host: /(^|\.)bidnetdirect\.com$/, registration: 'https://www.bidnetdirect.com/register', registration_model: 'account' },
  { id: 'bonfire', name: 'Bonfire', host: /(^|\.)(bonfirehub\.com|gobonfire\.com)$/, registration: 'https://vendor.bonfirehub.com/', registration_model: 'account' },
  { id: 'opengov', name: 'OpenGov Procurement', host: /(^|\.)opengov\.com$/, registration: 'https://procurement.opengov.com/signup', registration_model: 'account' },
  { id: 'demandstar', name: 'DemandStar', host: /(^|\.)demandstar\.com$/, registration: 'https://www.demandstar.com/', registration_model: 'account' },
  { id: 'periscope', name: 'Periscope S2G / BidSync', host: /(^|\.)(bidsync\.com|periscopeholdings\.com|mercell\.com)$/, registration: 'https://www.periscopeholdings.com/', registration_model: 'account' },
  { id: 'publicpurchase', name: 'Public Purchase', host: /(^|\.)publicpurchase\.com$/, registration: 'https://www.publicpurchase.com/gems/register/vendor/register', registration_model: 'account' },
  { id: 'ionwave', name: 'IonWave', host: /(^|\.)ionwave\.net$/, registration: null, registration_model: 'account' },
  { id: 'jaggaer', name: 'Jaggaer', host: /(^|\.)(jaggaer\.com|bidexpress\.com)$/, registration: null, registration_model: 'account' },
  { id: 'vendorregistry', name: 'Vendor Registry', host: /(^|\.)vendorregistry\.com$/, registration: null, registration_model: 'account' },
];
const PORTAL_LINK_RE = /https?:\/\/[^\s"'<>]*?(planetbids\.com|bidnetdirect\.com|bonfirehub\.com|gobonfire\.com|opengov\.com|demandstar\.com|bidsync\.com|publicpurchase\.com|ionwave\.net|jaggaer\.com|bidexpress\.com|vendorregistry\.com)[^\s"'<>]*/gi;

export function parseCsv(text, delim = ',') {
  const rows = []; let row = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true; else if (c === delim) { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}
export function rowsFromCsv(text, delim) {
  text = text.replace(/^\uFEFF/, ''); const firstLine = text.split(/\r?\n/, 1)[0];
  const [head, ...body] = parseCsv(text, delim || (firstLine.includes('\t') ? '\t' : ',')); const h = head.map((x) => x.trim().toLowerCase());
  const iName = h.findIndex((x) => /^(name|title|site|site name)$/.test(x)); const iUrl = h.findIndex((x) => /^(url|link|website|site url)$/.test(x));
  if (iUrl < 0) throw new Error('csv needs a url/link/website column; got ' + h.join(','));
  const extra = h.map((x, i) => [x, i]).filter(([, i]) => i !== iName && i !== iUrl);
  return body.map((r) => ({ name: (r[iName] || '').trim(), url: (r[iUrl] || '').trim(), extra: Object.fromEntries(extra.map(([k, i]) => [k, (r[i] || '').trim()]).filter(([, v]) => v)) })).filter((r) => r.url);
}
export function canonicalUrl(u) {
  let x; try { x = new URL(String(u).trim()); } catch { return null; }
  if (!/^https?:$/.test(x.protocol)) return null;
  x.hash = ''; for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid|gclid|sessionid)/i.test(k)) x.searchParams.delete(k);
  const host = x.hostname.toLowerCase().replace(/^www\d*\./, '');
  const path = x.pathname.replace(/\/+$/, '').toLowerCase() || '';
  return { host, path, key: host + path + (x.search ? x.search.toLowerCase() : ''), https: 'https://' + x.hostname.toLowerCase() + (x.pathname || '/') + x.search };
}
export function detectPlatform(url, name) {
  const c = canonicalUrl(url); if (!c) return null;
  for (const p of PLATFORMS) if (p.host.test(c.host)) return p;
  return null;
}
export function detectState(url, name) {
  const n = String(name || ''); const c = canonicalUrl(url); const host = c ? c.host : '';
  let m = n.match(/(?:,|\|)\s*([A-Z]{2})\b(?!\w)/) || n.match(/\b([A-Z]{2})\s*(?:-|–|\|)?\s*(?:Official|Government)/); if (m && STATES[m[1]]) return { state: m[1], basis: 'name' };
  const lc = n.toLowerCase();
  for (const [nm, ab] of Object.entries(NAME_TO_ABBR).sort((a, b) => b[0].length - a[0].length)) if (new RegExp('\\b' + nm + '\\b').test(lc) && !(nm === 'washington' && /washington state|wa\b/.test(lc) === false && /dc/.test(lc))) return { state: ab, basis: 'name' };
  m = host.match(/(?:^|\.)([a-z]{2})\.(?:gov|us)$/); if (m && STATES[m[1].toUpperCase()]) return { state: m[1].toUpperCase(), basis: 'host' };
  m = host.match(/^([a-z]+)\.([a-z]{2})\.gov$/); if (m && STATES[m[2].toUpperCase()]) return { state: m[2].toUpperCase(), basis: 'host' };
  const label = host.replace(/\.(gov|org|us|com|net)$/, '').split('.').pop();
  m = label.match(/^[a-z-]{4,}?(al|ak|az|ar|ca|co|ct|de|fl|ga|hi|id|il|in|ia|ks|ky|la|me|md|ma|mi|mn|ms|mo|mt|ne|nv|nh|nj|nm|ny|nc|nd|oh|ok|or|pa|ri|sc|sd|tn|tx|ut|vt|va|wa|wv|wi|wy)$/);
  if (m && /(county|city|town|village|borough|co|cityof|townof)?[a-z]{4,}/.test(label) && /\.gov$|\.us$/.test(host)) return { state: m[1].toUpperCase(), basis: 'host-suffix' };
  const stateSub = Object.entries(NAME_TO_ABBR).find(([nm]) => host.includes(nm.replace(/ /g, '')));
  return stateSub ? { state: stateSub[1], basis: 'host-name' } : { state: null, basis: null };
}
export function detectCategory(url, name) {
  const c = canonicalUrl(url); const s = (name + ' ' + (c ? c.host : '')).toLowerCase();
  if (/acquisition\.gov|sam\.gov|\.mil$|federal/.test(s)) return 'Federal';
  if (/\b(county|co\.)\b|county/.test(s)) return 'County';
  if (/\bstate of\b|department of|\bdept\b|\bdot\b|\bdsc|\bdol\b|\bdasny\b|\.(state|[a-z]{2})\.(gov|us)\b|^(www\.)?(maine|mn|ny|tn|in|nj|nh|ca|ga|ms)\.gov/.test(s)) return 'State';
  if (/school|isd|university|college|transit|authority|district|port of|airport/.test(s)) return 'Special district / agency';
  return 'Municipal';
}
// Pages that are NOT a bid listing (never become sources). Evaluated on the sheet URL + title.
export const EXCLUDE_RULES = [
  ['far_regulation', 'FAR regulation text (acquisition.gov)', (c) => /(^|\.)acquisition\.gov$/.test(c.host) && c.path.startsWith('/far')],
  ['grant_notice', 'NIH/grants notice, not procurement', (c) => c.host === 'grants.nih.gov'],
  ['how_to_guide', 'how-to / guidance page', (c, n) => /how-to-(build|write|respond)|how to (build|write|respond)/i.test(c.path + ' ' + n)],
  ['nyc_sbs_bid', 'NYC SBS "BIDs" = Business Improvement Districts, not bids', (c) => /(^|\.)nyc\.gov$/.test(c.host) && /\/site\/sbs\/neighborhoods\/bids/.test(c.path)],
  ['pdf_document', 'direct PDF/document link, not a listing', (c) => /\.(pdf|docx?|xlsx?|zip)$/i.test(c.path)],
  ['event_page', 'event page, not a listing', (c) => /\/events?\//.test(c.path)],
  ['archive_page', 'closed / previous / awarded / archive listing', (c, n) => /(closed[-_ ]?(bids|rfp|rfq|solicit)|closedbids|previous[-_ ]bids|prior[-_ ]to|archiv|awarded[-_ ]bids|past[-_ ]bids|cerradas)/i.test(c.path + ' ' + n) || /^(closed|previous|awarded)\b/i.test(n)],
  ['qa_response', 'Q&A / responses page for one solicitation', (c, n) => /(\bq\s?&\s?a\b|q-?and-?a|responses?[-_ ]to\b|questions?[-_ ]and[-_ ]answers?)/i.test(c.path + ' ' + n)],
  ['single_notice', 'single bid / notice page, not a listing', (c, n) => /bid_detail_t\d+_r\d+\.php$/.test(c.path) || /[?&](bidid|bid_id|bid|id)=\d+/i.test(c.search || '') || /\/(news-and-notices|news|newsflash)\//.test(c.path) || /^(notice )?inviting sealed bids|^invitation for bids\s[-–]|^rfp\s-\s/i.test(n)],
];
export function excludeReason(url, name) {
  const c = canonicalUrl(url); if (!c) return 'invalid_url';
  const x = { ...c, search: (() => { try { return new URL(url).search; } catch { return ''; } })() };
  for (const [code, why, fn] of EXCLUDE_RULES) if (fn(x, String(name || ''))) return `${code}: ${why}`;
  return null;
}
// Same agency, several URLs: keep the best listing. agencyKey groups by registrable host (state-gov hosts keep their subdomain).
const AGENCY_ALIAS = { 'cityofboston.gov': 'boston.gov' };
export function agencyKey(host) {
  const h = String(host).replace(/^www\d*\./, ''); const p = h.split('.');
  let key = p.length >= 3 && /^[a-z]{2}$/.test(p[p.length - 2]) && /^(gov|us)$/.test(p[p.length - 1]) ? p.slice(-3).join('.') : p.slice(-2).join('.');
  return AGENCY_ALIAS[key] || key;
}
const HEALTH_RANK = { working: 0, redirected: 1, needs_browser_check: 2, robots_disallowed: 3, broken: 4 };
export function listingScore(url, name) {
  const c = canonicalUrl(url); const t = (c ? c.path : '') + ' ' + name; let s = 0;
  if (/(open[-_ ]?(bids|rfp|solicit)|current[-_ ]?(bids|solicit)|active[-_ ]?bids|bids[-_ ]?(and|&)?[-_ ]?(rfps?|proposals)|solicitations?|bid[-_ ]?listings?)/i.test(t)) s += 3;
  if (/(bids?|rfps?|rfq|proposals|solicit)/i.test(t)) s += 2;
  if (/(purchasing|procurement)/i.test(t)) s += 1;
  if (/(construction|cip|capital|vendor[-_ ]registration|join)/i.test(t)) s -= 1;
  s -= (c ? c.path.split('/').filter(Boolean).length : 0) * 0.1;
  return s;
}
export function pickBestPerAgency(sites, checks, { allowMultiple = [] } = {}) {
  const groups = {}; for (const r of sites) (groups[agencyKey(r.canonical.host)] ||= []).push(r);
  const keep = [], dropped = [];
  for (const [k, list] of Object.entries(groups)) {
    if (list.length === 1 || allowMultiple.includes(k)) { keep.push(...list); continue; }
    const rank = (r) => [HEALTH_RANK[(checks[r.id] || {}).health] ?? 5, -listingScore((checks[r.id] && checks[r.id].final_url) || r.url, r.name)];
    const sorted = list.slice().sort((a, b) => { const x = rank(a), y = rank(b); return x[0] - y[0] || x[1] - y[1]; });
    keep.push(sorted[0]); for (const d of sorted.slice(1)) dropped.push({ rec: d, kept: sorted[0] });
  }
  return { keep, dropped };
}
export function ownerFromName(name) {
  let n = String(name || '').replace(/\.\.\.$/, '').trim();
  const parts = n.split(/\s+[|\-–—]\s+/); // "Bids | City of Fairhope, AL"
  const own = parts.find((p) => /\b(city|county|town|village|state|department|borough|township|authority|district)\b/i.test(p) && !/^(bids?|rfps?|open)\b/i.test(p));
  return (own || (parts.length > 1 ? parts[parts.length - 1] : '')).replace(/,\s*[A-Z]{2}\b.*$/, '').replace(/\s*-?\s*Official (Web)?[Ss]ite.*$/, '').trim() || null;
}
export function siteId(c, group) {
  const slug = c.host.replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return 'site_' + slug.slice(0, 50) + (group > 1 ? '_' + crypto.createHash('sha1').update(c.key).digest('hex').slice(0, 5) : '');
}
const sheet0 = (r, d) => r.sheet || d;
const LEGACY_EXCLUDE = /^(far_regulation|grant_notice|how_to_guide)/;
export function normalizeRows(rows, { existingHosts = {}, sheet = 'sheet' } = {}) {
  const seen = new Map(); const idPool = []; const out = []; const dupes = []; const invalid = []; const excluded = []; const existing = [];
  for (const r of rows) {
    const c = canonicalUrl(r.url); if (!c) { invalid.push(r); continue; }
    if (seen.has(c.key)) { const first = seen.get(c.key); if (!first.sheets.includes(sheet0(r, sheet))) first.sheets.push(sheet0(r, sheet)); dupes.push({ ...r, duplicate_of: first.url }); continue; }
    const rec = { ...r, canonical: c, sheets: [sheet0(r, sheet)] }; seen.set(c.key, rec);
    const ex = excludeReason(r.url, r.name);
    if (ex) { rec.reason = ex; rec.canonical = c; excluded.push(rec); if (!LEGACY_EXCLUDE.test(ex) && !/bid_detail_t\d+_r\d+/i.test(r.url)) idPool.push(rec); continue; }
    if (existingHosts[c.host]) { existing.push({ ...r, existing_source: existingHosts[c.host] }); continue; }
    out.push(rec); idPool.push(rec);
  }
  // ids stay stable when a later rule excludes a sibling URL: the per-host count includes rows excluded only by the newer rules
  const byHost = {}; for (const r of idPool) (byHost[r.canonical.host] ||= []).push(r);
  for (const r of excluded) { const g = (byHost[r.canonical.host] || [r]).length; r.id = siteId(r.canonical, g); }
  for (const r of out) {
    const g = byHost[r.canonical.host].length; r.id = siteId(r.canonical, g); r.same_host_count = g;
    const plat = detectPlatform(r.url, r.name); const st = detectState(r.url, r.name);
    Object.assign(r, { platform: plat ? plat.id : null, platform_name: plat ? plat.name : 'Agency website', state: st.state, state_basis: st.basis,
      category: detectCategory(r.url, r.name), owner: ownerFromName(r.name) });
  }
  return { sites: out, duplicates: dupes, invalid, excluded, existing };
}
export function scanHtml(html, baseUrl) {
  const out = { rss_url: null, notify_url: null, vendor_registration_url: null, portal_links: [], login_form: false };
  const abs = (h) => { try { return new URL(h.replace(/&amp;/g, '&'), baseUrl).href; } catch { return null; } };
  const m = html.match(/<link[^>]+type=["']application\/(?:rss|atom)\+xml["'][^>]*>/i);
  if (m) { const h = m[0].match(/href=["']([^"']+)/i); if (h) out.rss_url = abs(h[1]); }
  for (const a of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,200}?)<\/a>/gi)) {
    const href = a[1], text = a[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!out.rss_url && /(^|[\/_.-])rss(\.|\/|$|\?)|rss feed|\.xml$/i.test(href + ' ' + text) && !/sitemap/i.test(href)) out.rss_url = abs(href);
    if (!out.notify_url && /notify ?me|email alerts?|e-?notifications?|subscribe|sign up for (bid|alert)|listserv|mailing list/i.test(text + ' ' + href)) out.notify_url = abs(href);
    if (!out.vendor_registration_url && /vendor (registration|list|portal)|register (as|for|with)|supplier registration|bidder('s)? (list|registration)|join our vendor/i.test(text)) out.vendor_registration_url = abs(href);
  }
  const plats = new Set(); for (const m2 of html.matchAll(PORTAL_LINK_RE)) { const p = detectPlatform(m2[0]); if (p && !plats.has(p.id)) { plats.add(p.id); out.portal_links.push({ platform: p.id, url: m2[0].replace(/&amp;/g, '&').slice(0, 300) }); } }
  out.login_form = /<input[^>]+type=["']?password/i.test(html);
  return out;
}

export const USABLE = new Set(['working', 'redirected']);
export function applyOverrides(rec, overrides) {
  const o = (overrides || {})[rec.canonical.host]; if (!o) return rec;
  if (o.state) { rec.state = o.state; rec.state_basis = 'override'; }
  if (o.owner) rec.owner = o.owner; if (o.level) rec.category = o.level;
  return rec;
}
// access: public | registration_recommended | login_required (from platform + what the page itself shows)
export function accessFor(rec, check) {
  const plat = PLATFORMS.find((p) => p.id === rec.platform);
  if (check && (check.login_form || check.login_wall)) return { access: 'login_required', why: check.login_wall ? 'redirects to a login page' : 'password form on the listing page' };
  if (plat) return { access: 'registration_recommended', why: `${plat.name} vendor account needed for documents/alerts/submission` };
  const linked = (check && check.portal_links) || [];
  if (linked.length) return { access: 'registration_recommended', why: 'bids are published through ' + linked.map((l) => (PLATFORMS.find((p) => p.id === l.platform) || {}).name).join(', ') };
  if (check && check.vendor_registration_url) return { access: 'registration_recommended', why: 'agency offers a vendor list / registration' };
  return { access: 'public', why: 'listing page is public' };
}
export function buildSiteSource(rec, check, identity, { sheet = 'sheet' } = {}) {
  const usable = check && USABLE.has(check.health);
  const acc = accessFor(rec, check); const plat = PLATFORMS.find((p) => p.id === rec.platform) || null;
  const needsCred = acc.access !== 'public' && (acc.access === 'login_required' || !!plat);
  const url = usable && check.final_url ? check.final_url : rec.canonical.https;
  const blocked = check && (check.health === 'needs_browser_check' || check.health === 'robots_disallowed');
  const regPlatforms = [...new Set([rec.platform, ...(((check && check.portal_links) || []).map((l) => l.platform))].filter(Boolean))];
  return {
    schema: 'gjh.source.v1', id: rec.id, name: (rec.name || rec.canonical.host).replace(/\s*\.\.\.$/, '').slice(0, 160), type: 'scrape', enabled: !!usable, track: 'license', partner: null,
    category: rec.category || 'Municipal', priority: 3, intake: 'site_monitor', parser: 'none', url,
    generated_by: 'scripts/import-site-sheets.mjs',
    site: { owner: rec.owner || null, jurisdiction: { state: rec.state || null, level: rec.category || null, basis: rec.state_basis || null }, platform: rec.platform, platform_name: rec.platform_name, cms: (check && check.civicplus) || /^\/\d{2,5}\/[A-Za-z]/.test(rec.canonical.path) ? 'CivicPlus' : null,
      original_url: rec.url, cross_host_redirect: !!(usable && check.final_url && canonicalUrl(check.final_url) && canonicalUrl(check.final_url).host !== rec.canonical.host), source_sheet: (rec.sheets || [sheet]).join('+'), same_host_count: rec.same_host_count, kind: 'bid_listing', portals_linked: regPlatforms.filter((p) => p !== rec.platform),
      access: acc.access, access_basis: acc.why, registration_required: acc.access !== 'public',
      registration_urls: [...new Set([plat && plat.registration, check && check.vendor_registration_url, ...regPlatforms.map((p) => (PLATFORMS.find((x) => x.id === p) || {}).registration)].filter(Boolean))],
      alerts: { notify_url: (check && check.notify_url) || null, rss_url: (check && check.rss_url) || null, email_alerts_available: !!(check && check.notify_url) } },
    auth: needsCred ? { method: 'form', credential_ref: ((identity.platform_credentials || {})[rec.platform] || {}).credential_ref || identity.credential_ref, login_url: (check && check.final_url) || url, mfa: false } : { method: 'none' },
    fetch: { mode: 'page', search_urls: [url], rate_limit: { per_minute: 1 }, monitor: { fingerprint: true, health: true } },
    terms: { tos_url: null, automation: check && check.health === 'robots_disallowed' ? 'prohibited' : 'unknown', reviewed_on: '',
      notes: 'Daily health + fingerprint check is one polite GET of a public page (robots.txt respected). Extracting opportunities or logging in is not enabled until terms are reviewed.' + (blocked ? ' Needs a human/browser check (bot wall).' : '') },
    monitor: check ? { health: check.health, reason: check.reason, http_status: check.http_status, final_url: check.final_url, checked_at: check.checked_at, fingerprint: check.fingerprint || null } : null,
  };
}
const canon = (u) => { const c = canonicalUrl(u); return c ? c.key : u; };
// prev: {health, final_url, url, fingerprint} (or undefined for first check); next: check result. -> { changes:[{id,field,old_value,new_value}], fingerprint_changed, url_changed, health_changed }
export function diffCheck(id, prev, next) {
  const out = { changes: [], fingerprint_changed: false, url_changed: false, health_changed: false };
  if (!prev) return out;
  const settled = prev.health === 'redirected' && next.health === 'working';   // we now request the redirect target directly
  if (prev.health && prev.health !== next.health && !settled) { out.health_changed = true; out.changes.push({ id, field: 'source.health', old_value: prev.health, new_value: next.health }); }
  const before = prev.final_url || prev.url;
  if (before && next.final_url && USABLE.has(next.health) && canon(before) !== canon(next.final_url)) { out.url_changed = true; out.changes.push({ id, field: 'source.url', old_value: before, new_value: next.final_url }); }
  if (prev.fingerprint && next.fingerprint && prev.fingerprint !== next.fingerprint) out.fingerprint_changed = true;
  return out;
}
