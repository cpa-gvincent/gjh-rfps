// Access-backed read API for rfps.gjh-inc.com.
// Verifies a Cloudflare Access JWT, checks VIEWER_EMAILS, then runs fixed SELECTs.
// The service role key is read from the environment only. Do not log tokens, assertions, or keys.

const SELECTS = {
  licenses: 'unique_id,link,due_date,title,agency,partner_id,fit_score,status,source',
  projects: 'unique_id,link,last_activity,title,customer,partner_id,stage,fit_score,status',
  pipeline: 'unique_id,link,month_bucket,due_date,title,org,track,priority,next_action,documents',
  sources: 'id,name,type,platform,state,health,last_checked,registration_required,registration_url,url,final_url,credential_ref,enabled,access,owner,health_reason',
  documents: 'id,category,filename,version,storage_provider,storage_path,source_url,fetched_at',
  details: 'category,data,updated_at',
};
const ORDERS = {
  licenses: 'due_date.asc.nullslast',
  projects: 'last_activity.desc.nullslast',
  pipeline: 'month_bucket.asc,priority.desc',
  sources: 'name.asc',
  documents: 'category.asc,filename.asc,version.desc',
  details: 'category.asc',
};
const LIMITS = { licenses: '2000', projects: '2000', pipeline: '2000', sources: '5000', documents: '500', details: '50' };
const TABLES = {
  licensesOpen: 'v_licenses_open',
  licensesAll: 'opportunities_license',
  projects: 'v_projects_open',
  pipeline: 'v_pipeline_6mo',
  sources: 'sources',
  documents: 'documents',
  details: 'opportunity_details',
};
const DOC_CATEGORIES = 'solicitation|amendment|q_and_a|pricing|specs_sow|forms_certs|submission|award|correspondence|other';
const STORAGE_PATH = new RegExp(`^(license|project)/(${DOC_CATEGORIES})/([A-Za-z0-9][A-Za-z0-9._-]*)/v([1-9][0-9]{0,3})/([A-Za-z0-9][A-Za-z0-9._-]*)$`);
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const JWKS_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 60;

let jwksCache = null;

export function resetJwksCache() {
  jwksCache = null;
}

export function parseViewerEmails(value) {
  if (value == null) return [];
  const out = [];
  const seen = new Set();
  for (const part of String(value).split(/[,;]+/)) {
    const email = part.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    out.push(email);
  }
  return out;
}

export function emailAllowed(email, allow) {
  const list = Array.isArray(allow) ? allow.map((e) => String(e).trim().toLowerCase()) : parseViewerEmails(allow);
  const normalized = normalizeEmail(email);
  return !!normalized && list.includes(normalized);
}

export function isUniqueId(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 120) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value)) return false;
  return !value.includes('..');
}

export function isSafeStoragePath(value) {
  if (typeof value !== 'string' || value.length < 1 || value.length > 300) return false;
  if (value.includes('\\') || value.includes('\0') || value.includes('..')) return false;
  if (/%2e|%2f|%5c/i.test(value)) return false;
  const match = STORAGE_PATH.exec(value);
  if (!match) return false;
  const filename = match[5];
  return isUniqueId(match[3]) && filename.length <= 120 && !filename.startsWith('.');
}

export function resolveRoute(method, pathname, searchParams) {
  const params = searchParams || new URLSearchParams();
  const name = routeName(pathname);
  if (!name || !/^[A-Z]+$/.test(method || '')) return null;
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) return null;

  if (name === 'licenses' && method === 'GET') {
    if (keys.some((key) => key !== 'open_only')) return null;
    const openOnly = params.get('open_only');
    if (openOnly != null && openOnly !== '0' && openOnly !== '1') return null;
    return { name, kind: 'list', table: openOnly === '0' ? TABLES.licensesAll : TABLES.licensesOpen, uniqueId: '' };
  }
  if (name === 'projects' && method === 'GET') {
    if (keys.length) return null;
    return { name, kind: 'list', table: TABLES.projects, uniqueId: '' };
  }
  if (name === 'pipeline' && method === 'GET') {
    if (keys.length) return null;
    return { name, kind: 'list', table: TABLES.pipeline, uniqueId: '' };
  }
  if (name === 'sources' && method === 'GET') {
    if (keys.length) return null;
    return { name, kind: 'list', table: TABLES.sources, uniqueId: '' };
  }
  if (name === 'me' && method === 'GET') {
    if (keys.length) return null;
    return { name, kind: 'me', table: '', uniqueId: '' };
  }
  if ((name === 'documents' || name === 'details') && method === 'GET') {
    if (keys.some((key) => key !== 'unique_id')) return null;
    const uniqueId = params.get('unique_id') || '';
    if (!isUniqueId(uniqueId)) return null;
    return { name, kind: 'byId', table: name === 'documents' ? TABLES.documents : TABLES.details, uniqueId };
  }
  if (name === 'doc-link' && method === 'POST') {
    if (keys.length) return null;
    return { name, kind: 'sign', table: '', uniqueId: '' };
  }
  return null;
}

export function assertionFromRequest(request) {
  const header = request?.headers?.get('Cf-Access-Jwt-Assertion');
  if (typeof header === 'string' && header.trim()) return header.trim();
  return cookieValue(request?.headers?.get('cookie') || '', 'CF_Authorization');
}

export async function verifyAccessJwt(token, env) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 8192) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((part) => !/^[A-Za-z0-9_-]+$/.test(part))) return null;
  const header = decodeJson(parts[0]);
  const payload = decodeJson(parts[1]);
  if (!header || !payload) return null;
  if (header.alg !== 'RS256' || header.crit) return null;
  if (typeof header.kid !== 'string' || !header.kid) return null;

  const domain = teamDomain(env);
  const audience = typeof env?.CF_ACCESS_AUD === 'string' ? env.CF_ACCESS_AUD.trim() : '';
  if (!domain || !audience) return null;
  if (!audienceMatches(payload.aud, audience)) return null;
  if (payload.iss !== `https://${domain}`) return null;
  if (!fresh(payload)) return null;
  const email = normalizeEmail(payload.email);
  if (!email) return null;

  const jwk = await jwkForKid(domain, header.kid);
  if (!jwk) return null;
  const ok = await verifyRs256(`${parts[0]}.${parts[1]}`, parts[2], jwk);
  if (!ok) return null;
  return { email };
}

export async function handleApiRequest(context) {
  const request = context?.request;
  const env = context?.env || {};
  if (!request?.url) return json(400, { error: 'Bad request' });
  let url;
  try { url = new URL(request.url); } catch { return json(400, { error: 'Bad request' }); }
  const route = resolveRoute(request.method, url.pathname, url.searchParams);
  if (!route) return json(404, { error: 'Not found' });

  const assertion = assertionFromRequest(request);
  if (!assertion) return json(401, { error: 'Sign-in required' });
  const identity = await verifyAccessJwt(assertion, env);
  if (!identity?.email) return json(401, { error: 'Sign-in required' });
  if (!emailAllowed(identity.email, env.VIEWER_EMAILS)) return json(403, { error: 'Email not allowlisted' });
  if (route.kind === 'me') return json(200, { email: identity.email, role: 'viewer' });

  const key = serviceKey(env.SUPABASE_SERVICE_ROLE_KEY);
  const base = supabaseUrl(env.SUPABASE_URL);
  const schema = (env.SUPABASE_SCHEMA || 'rfps').trim();
  if (!key || !base || schema !== 'rfps') return json(503, { error: 'Data API is not configured' });
  if (route.kind === 'sign') return signDocument(request, base, key);
  return selectRows(route, base, schema, key);
}

function routeName(pathname) {
  if (typeof pathname !== 'string' || pathname.includes('\\') || pathname.includes('\0')) return '';
  let path = pathname;
  if (/%2e|%2f|%5c/i.test(path)) {
    try {
      const decoded = decodeURIComponent(path);
      if (decoded.includes('..') || decoded.includes('\\') || decoded.includes('\0')) return '';
      path = decoded;
    } catch { return ''; }
  }
  if (path.includes('..') || !path.startsWith('/api/')) return '';
  const rest = path.slice('/api/'.length);
  if (!rest || rest.includes('/') || !/^[a-z0-9-]+$/.test(rest)) return '';
  return rest;
}

function normalizeEmail(email) {
  if (typeof email !== 'string') return '';
  const value = email.trim().toLowerCase();
  return EMAIL.test(value) ? value : '';
}

function teamDomain(env) {
  const domain = typeof env?.CF_ACCESS_TEAM_DOMAIN === 'string' ? env.CF_ACCESS_TEAM_DOMAIN.trim().toLowerCase() : '';
  if (!/^[a-z0-9.-]+$/.test(domain) || domain.includes('..') || !domain.endsWith('.cloudflareaccess.com')) return '';
  return domain;
}

function audienceMatches(aud, expected) {
  if (typeof aud === 'string') return aud === expected;
  return Array.isArray(aud) && aud.some((item) => item === expected);
}

function fresh(payload) {
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return false;
  if (payload.exp + CLOCK_SKEW_S < now) return false;
  if (payload.nbf != null && (typeof payload.nbf !== 'number' || payload.nbf - CLOCK_SKEW_S > now)) return false;
  return true;
}

function decodeJson(part) {
  try {
    return JSON.parse(new TextDecoder().decode(b64urlToBytes(part)));
  } catch {
    return null;
  }
}

function b64urlToBytes(value) {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  const b64 = value.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function jwkForKid(domain, kid) {
  const keys = await loadJwks(domain, false);
  if (keys?.some((key) => key.kid === kid)) return keys.find((key) => key.kid === kid);
  const refreshed = await loadJwks(domain, true);
  return refreshed?.find((key) => key.kid === kid) || null;
}

async function loadJwks(domain, force) {
  const url = `https://${domain}/cdn-cgi/access/certs`;
  const now = Date.now();
  if (!force && jwksCache && jwksCache.url === url && now - jwksCache.at < JWKS_TTL_MS) return jwksCache.keys;
  let response;
  try {
    response = await fetch(url, { method: 'GET', redirect: 'manual' });
  } catch {
    return null;
  }
  if (!response || response.status !== 200) return null;
  let body;
  try { body = await response.json(); } catch { return null; }
  const keys = Array.isArray(body?.keys)
    ? body.keys.filter((key) => key && key.kty === 'RSA' && typeof key.n === 'string' && typeof key.e === 'string' && typeof key.kid === 'string')
    : [];
  if (!keys.length) return null;
  jwksCache = { url, keys, at: now };
  return keys;
}

async function verifyRs256(signingInput, signaturePart, jwk) {
  try {
    const key = await crypto.subtle.importKey(
      'jwk',
      { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlToBytes(signaturePart), new TextEncoder().encode(signingInput));
  } catch {
    return false;
  }
}

function serviceKey(value) {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  if (key.length < 20 || /^replace/i.test(key) || /[\s\r\n]/.test(key)) return '';
  return key;
}

function supabaseUrl(value) {
  if (typeof value !== 'string') return '';
  const url = value.trim().replace(/\/$/, '');
  return /^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url) ? url : '';
}

async function selectRows(route, base, schema, key) {
  const query = new URLSearchParams();
  query.set('select', SELECTS[route.name]);
  query.set('order', ORDERS[route.name]);
  if (LIMITS[route.name]) query.set('limit', LIMITS[route.name]);
  if (route.kind === 'byId') query.set('unique_id', `eq.${route.uniqueId}`);
  const target = new URL(`/rest/v1/${route.table}`, `${base}/`);
  target.search = query.toString();
  let response;
  try {
    response = await fetch(target, { method: 'GET', headers: supabaseHeaders(key, schema), redirect: 'manual' });
  } catch {
    return json(502, { error: 'Load failed' });
  }
  if (!response || response.status < 200 || response.status >= 300) return json(502, { error: 'Load failed' });
  let rows;
  try { rows = await response.json(); } catch { return json(502, { error: 'Load failed' }); }
  if (!Array.isArray(rows)) return json(502, { error: 'Load failed' });
  return json(200, rows);
}

async function signDocument(request, base, key) {
  let text = '';
  try { text = await request.text(); } catch { return json(400, { error: 'Bad request' }); }
  if (text.length > 2000) return json(400, { error: 'Bad request' });
  let body;
  try { body = JSON.parse(text); } catch { return json(400, { error: 'Bad request' }); }
  const storagePath = typeof body?.path === 'string' ? body.path : typeof body?.storage_path === 'string' ? body.storage_path : '';
  if (!isSafeStoragePath(storagePath)) return json(400, { error: 'Bad request' });
  const encoded = storagePath.split('/').map(encodeURIComponent).join('/');
  let response;
  try {
    response = await fetch(`${base}/storage/v1/object/sign/rfp-docs/${encoded}`, {
      method: 'POST',
      headers: { ...supabaseHeaders(key, 'rfps'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresIn: 300 }),
      redirect: 'manual',
    });
  } catch {
    return json(502, { error: 'Link failed' });
  }
  if (!response || response.status < 200 || response.status >= 300) return json(502, { error: 'Link failed' });
  let payload;
  try { payload = await response.json(); } catch { return json(502, { error: 'Link failed' }); }
  const signed = payload?.signedURL || payload?.signedUrl || '';
  if (typeof signed !== 'string' || !signed) return json(502, { error: 'Link failed' });
  let full;
  try { full = new URL(signed.startsWith('http') ? signed : `${base}/storage/v1${signed}`); } catch { return json(502, { error: 'Link failed' }); }
  if (full.protocol !== 'https:' || full.host !== new URL(base).host) return json(502, { error: 'Link failed' });
  return json(200, { url: full.toString() });
}

function supabaseHeaders(key, schema) {
  return { apikey: key, Authorization: `Bearer ${key}`, 'Accept-Profile': schema, Accept: 'application/json' };
}

function cookieValue(header, name) {
  if (!header) return '';
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(index + 1).trim()); } catch { return ''; }
  }
  return '';
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' },
  });
}
