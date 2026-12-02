// lib/monitor/check.mjs — polite health + fingerprint check for a listing page. Used by scripts/import-site-sheets.mjs and the daily delta.
// Politeness: honest descriptive UA, robots.txt respected (one fetch per host per run), >=2s between requests to one host, low global
// concurrency, 15s timeout, one GET per site per run, body capped. No cookies, no login, no form posting.
import crypto from 'node:crypto';
import { scanHtml, canonicalUrl } from './sites.mjs';

export const UA = 'Mozilla/5.0 (compatible; GJH-RFP-Monitor/1.0; +https://rfps.gjh-inc.com; contact george@gjh-inc.com)';
const BOT_WALL = /(just a moment|attention required|cf-browser-verification|cf-challenge|enable javascript and cookies|access denied|errors\.edgesuite\.net|akamai|incapsula|imperva|perimeterx|px-captcha|captcha|are you a robot|request unsuccessful|bot detection|ddos protection)/i;
const SOFT_404 = /(page (not found|cannot be found|doesn.t exist|does not exist)|404 (error|not found)|<title>[^<]*(404|not found)[^<]*<\/title>|no longer available|has been (moved|removed))/i;

export function normalizeForFingerprint(html) {
  let t = String(html || '');
  t = t.replace(/<!--[\s\S]*?-->/g, ' ').replace(/<(script|style|noscript|svg|head|iframe|form)\b[\s\S]*?<\/\1>/gi, ' ');
  const links = [...t.matchAll(/<a\b[^>]*href=["']([^"'#]+)["']/gi)].map((m) => m[1]).filter((h) => /bid|rfp|rfq|rfi|ifb|solicit|proposal|quote|tender|\.pdf|detail|addend|notice/i.test(h)).map((h) => h.replace(/[?&](utm_[^&]*|session[^&]*|token[^&]*)/gi, '')).sort();
  t = t.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/&[a-z#0-9]+;/gi, ' ');
  t = t.replace(/\b(copyright|©)\s*\d{4}[^.\n]{0,60}/gi, ' ').replace(/\b(last (updated|modified)|updated)\s*:?[^.\n]{0,40}\d{4}/gi, ' ').replace(/\b(today is|current time)[^.\n]{0,40}/gi, ' ');
  t = t.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 300000);
  return { text: t, links };
}
export function fingerprint(html) { const n = normalizeForFingerprint(html); return { fingerprint: crypto.createHash('sha256').update(n.text + '\n' + n.links.join('\n')).digest('hex'), chars: n.text.length, links: n.links.length }; }

function sameLocation(a, b) {
  const x = canonicalUrl(a), y = canonicalUrl(b); if (!x || !y) return false;
  return x.host === y.host && x.path === y.path && x.key === y.key || (x.host === y.host && x.path === y.path);
}
// Pure classifier: (request url, response summary) -> health. status null + error => network failure.
export function classifyHealth({ url, status, finalUrl, body = '', error = null, contentType = '' }) {
  if (error) {
    const e = String(error);
    if (/UNABLE_TO_VERIFY|CERT_|certificate|self.signed|ERR_TLS|EPROTO|ECONNRESET|socket hang up|UND_ERR_SOCKET/i.test(e)) return { health: 'needs_browser_check', reason: 'TLS chain or connection reset (often works in a real browser): ' + e.slice(0, 80) };
    if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|certificate|CERT_|ERR_TLS|EPROTO|self.signed|ECONNRESET|UND_ERR|timeout|aborted|TimeoutError/i.test(e)) return { health: 'broken', reason: 'network: ' + e.slice(0, 120) };
    return { health: 'broken', reason: 'error: ' + e.slice(0, 120) };
  }
  if (status === 403 || status === 429 || status === 401 || status === 406 || status === 999 || ((status === 503 || status === 202 || status === 200) && /you are being redirected|sucuri|checking your browser/i.test(body.slice(0, 3000)) && body.length < 6000) || ((status === 503 || status === 202) && BOT_WALL.test(body)) || (status === 200 && body.length < 4000 && BOT_WALL.test(body) && !/<a\b/i.test(body.replace(/<script[\s\S]*?<\/script>/gi, '')))) return { health: 'needs_browser_check', reason: `bot-wall or access control (HTTP ${status})` };
  if (status >= 300 && status < 400) return { health: 'needs_browser_check', reason: `redirect not followed (HTTP ${status}; cookie/JS challenge?)` };
  if (status === 404 || status === 410) return { health: 'broken', reason: 'HTTP ' + status };
  if (status >= 500) return { health: 'broken', reason: 'HTTP ' + status };
  if (status >= 400) return { health: 'broken', reason: 'HTTP ' + status };
  if (status >= 200 && status < 300) {
    if (/pdf|image|zip|octet/i.test(contentType) && !/html/i.test(contentType)) return sameLocation(url, finalUrl) ? { health: 'working', reason: 'non-html document' } : { health: 'broken', reason: 'redirects to a document (page replaced by a file)' };
    const head = body.slice(0, 20000);
    if (SOFT_404.test(head) && body.length < 60000 && /<title>[^<]*(404|not found|no longer)/i.test(head)) return { health: 'broken', reason: 'soft 404 page' };
    const f = canonicalUrl(finalUrl), u = canonicalUrl(url);
    if (f && u && u.path && u.path !== '' && (f.path === '' || f.path === '/') && f.host === u.host) return { health: 'broken', reason: 'redirects to site root (page likely removed)' };
    if (f && u && /\/(login|signin|sign-in|sso|auth|account\/login)\b/i.test(f.path) && !/\/(login|signin|sign-in|sso|auth)\b/i.test(u.path)) return { health: sameLocation(url, finalUrl) ? 'working' : 'redirected', reason: 'redirects to a login page', login_wall: true };
    return sameLocation(url, finalUrl) ? { health: 'working', reason: 'HTTP ' + status } : { health: 'redirected', reason: `redirected to ${finalUrl}` };
  }
  return { health: 'broken', reason: 'HTTP ' + status };
}

export function parseRobots(txt, ua = 'GJH-RFP-Monitor') {
  const groups = []; let cur = null;
  for (const line of String(txt || '').split(/\r?\n/)) {
    const m = line.replace(/#.*/, '').match(/^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*$/); if (!m) continue;
    const k = m[1].toLowerCase(), v = m[2];
    if (k === 'user-agent') { if (!cur || cur.rules.length) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); }
    else if (cur && (k === 'disallow' || k === 'allow')) cur.rules.push([k, v]);
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && ua.toLowerCase().includes(a))); const use = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  const rules = use.flatMap((g) => g.rules).filter(([, v]) => v);
  return (path) => {
    let best = null;
    for (const [k, v] of rules) {
      const rx = new RegExp('^' + v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
      if (rx.test(path) && (!best || v.length > best.len || (v.length === best.len && k === 'allow'))) best = { k, len: v.length };
    }
    return !best || best.k === 'allow';
  };
}

async function readCapped(res, cap) {
  const reader = res.body && res.body.getReader ? res.body.getReader() : null; if (!reader) return (await res.text()).slice(0, cap);
  const chunks = []; let n = 0;
  while (n < cap) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); n += value.length; }
  try { await reader.cancel(); } catch { /* ignore */ }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8').slice(0, cap);
}
export async function checkSite(url, { fetchImpl = globalThis.fetch, timeoutMs = 15000, robots = null, retries = 1 } = {}) {
  const out = { url, checked_at: new Date().toISOString(), http_status: null, final_url: null, health: null, reason: null, fingerprint: null };
  const u = canonicalUrl(url); if (robots && u && !robots(new URL(url).pathname + new URL(url).search)) return { ...out, health: 'robots_disallowed', reason: 'robots.txt disallows this path for our user agent' };
  let lastErr = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetchImpl(url, { redirect: 'follow', headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'en-US,en;q=0.8' }, signal: AbortSignal.timeout(timeoutMs) });
      const ct = res.headers.get('content-type') || ''; const body = /html|xml|text/i.test(ct) || !ct ? await readCapped(res, 1500000) : '';
      const finalUrl = res.url || url;
      const c = classifyHealth({ url, status: res.status, finalUrl, body, contentType: ct });
      Object.assign(out, { http_status: res.status, final_url: finalUrl, content_type: ct, ...c });
      if (/html/i.test(ct) && res.status < 400) { Object.assign(out, fingerprint(body)); const sc = scanHtml(body, finalUrl); Object.assign(out, { rss_url: sc.rss_url, notify_url: sc.notify_url, vendor_registration_url: sc.vendor_registration_url, portal_links: sc.portal_links, login_form: sc.login_form, civicplus: /civicplus|civicengage|civiccms/i.test(body.slice(0, 200000)) }); }
      return out;
    } catch (e) { lastErr = e; if (attempt < retries) await new Promise((r) => setTimeout(r, 1500)); }
  }
  const msg = (lastErr && ((lastErr.cause && (lastErr.cause.code || lastErr.cause.message)) || lastErr.message || lastErr.name)) || 'unknown';
  return { ...out, ...classifyHealth({ url, error: String(msg) }) };
}

// Run checks with low global concurrency and per-host spacing. items: [{id, url}]. robots.txt fetched once per host.
export async function checkMany(items, { concurrency = 4, hostDelayMs = 2000, fetchImpl = globalThis.fetch, timeoutMs = 15000, onResult = () => {} } = {}) {
  const robotsByHost = new Map(); const lastHit = new Map(); const results = []; let i = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  async function turn(host) { const t = Math.max(0, (lastHit.get(host) || 0) + hostDelayMs - Date.now()); lastHit.set(host, Date.now() + t); if (t) await wait(t); }
  async function robotsFor(url) {
    const x = new URL(url); const key = x.origin; if (robotsByHost.has(key)) return robotsByHost.get(key);
    const p = (async () => { try { await turn(x.host); const r = await fetchImpl(x.origin + '/robots.txt', { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(8000), redirect: 'follow' }); if (!r.ok || !/text|plain/i.test(r.headers.get('content-type') || 'text/plain')) return null; return parseRobots((await readCapped(r, 200000))); } catch { return null; } })();
    robotsByHost.set(key, p); return p;
  }
  async function worker() {
    while (i < items.length) {
      const it = items[i++]; let r;
      try { const host = new URL(it.url).host; const robots = await robotsFor(it.url); await turn(host); r = await checkSite(it.url, { fetchImpl, timeoutMs, robots }); } catch (e) { r = { url: it.url, health: 'broken', reason: 'error: ' + String(e.message).slice(0, 100), checked_at: new Date().toISOString() }; }
      r.id = it.id; results.push(r); onResult(r);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return results;
}
