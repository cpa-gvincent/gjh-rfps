import test from 'node:test';
import assert from 'node:assert/strict';
import { createSign, generateKeyPairSync } from 'node:crypto';
import {
  assertionFromRequest, emailAllowed, handleApiRequest, isSafeStoragePath, isUniqueId, parseViewerEmails,
  resetJwksCache, resolveRoute, verifyAccessJwt,
} from '../lib/viewer-api.mjs';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = publicKey.export({ format: 'jwk' });
const PUB = { kty: 'RSA', alg: 'RS256', use: 'sig', kid: 'test-kid', n: publicJwk.n, e: publicJwk.e };
const LICENSES_SELECT = 'unique_id,link,due_date,title,agency,partner_id,fit_score,status,source';
const PROJECTS_SELECT = 'unique_id,link,last_activity,title,customer,partner_id,stage,fit_score,status';
const PIPELINE_SELECT = 'unique_id,link,month_bucket,due_date,title,org,track,priority,next_action,documents';
const SOURCES_SELECT = 'id,name,type,platform,state,health,last_checked,registration_required,registration_url,url,final_url,credential_ref,enabled,access,owner,health_reason';
const DOCUMENTS_SELECT = 'id,category,filename,version,storage_provider,storage_path,source_url,fetched_at';

function baseEnv(over = {}) {
  return {
    CF_ACCESS_TEAM_DOMAIN: 'gjh-inc.cloudflareaccess.com',
    CF_ACCESS_AUD: 'test-aud',
    VIEWER_EMAILS: 'george@gjh-inc.com,consult@gjh-inc.com;jasmine@gjh-inc.com',
    SUPABASE_URL: 'https://ocfumwfeqccdwoawqlmg.supabase.co',
    SUPABASE_SCHEMA: 'rfps',
    SUPABASE_SERVICE_ROLE_KEY: 'test-service-key-not-real',
    ...over,
  };
}
function claims(over = {}) {
  const now = Math.floor(Date.now() / 1000);
  return { aud: 'test-aud', iss: 'https://gjh-inc.cloudflareaccess.com', email: 'consult@gjh-inc.com', exp: now + 600, iat: now, nbf: now, sub: 'user-1', ...over };
}
function signToken(payload, { alg = 'RS256', kid = 'test-kid', key = privateKey } = {}) {
  const h = Buffer.from(JSON.stringify({ alg, kid, typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  if (alg === 'none') return `${h}.${p}.notasignature`;
  const signer = createSign('RSA-SHA256');
  signer.update(`${h}.${p}`);
  signer.end();
  return `${h}.${p}.${signer.sign(key).toString('base64url')}`;
}
function flipSig(token) {
  const parts = token.split('.');
  const sig = parts[2];
  const i = 8;
  parts[2] = sig.slice(0, i) + (sig[i] === 'A' ? 'B' : 'A') + sig.slice(i + 1);
  return parts.join('.');
}
async function withFetch(handler, fn) {
  resetJwksCache();
  const prev = globalThis.fetch;
  globalThis.fetch = handler;
  try { return await fn(); } finally { globalThis.fetch = prev; resetJwksCache(); }
}
function jwksResponse() {
  return Response.json({ keys: [PUB] });
}
function callApi(pathname, { method = 'GET', token, cookie, body, env } = {}) {
  const headers = new Headers();
  if (token) headers.set('Cf-Access-Jwt-Assertion', token);
  if (cookie) headers.set('cookie', cookie);
  if (body != null) headers.set('content-type', 'application/json');
  const request = new Request('https://rfps.gjh-inc.com' + pathname, {
    method, headers, body: body == null ? undefined : JSON.stringify(body),
  });
  return handleApiRequest({ request, env: env || baseEnv() });
}

test('parseViewerEmails splits commas and semicolons and lowercases', () => {
  assert.deepEqual(
    parseViewerEmails(' George@gjh-inc.com, consult@gjh-inc.com; jasmine@gjh-inc.com ,,george@gjh-inc.com'),
    ['george@gjh-inc.com', 'consult@gjh-inc.com', 'jasmine@gjh-inc.com'],
  );
  assert.deepEqual(parseViewerEmails(''), []);
  assert.deepEqual(parseViewerEmails(null), []);
  assert.equal(emailAllowed('George@gjh-inc.com', 'george@gjh-inc.com;consult@gjh-inc.com'), true);
  assert.equal(emailAllowed('stranger@example.com', ['george@gjh-inc.com']), false);
  assert.equal(emailAllowed('not-an-email', 'not-an-email'), false);
});

test('resolveRoute allows the fixed read-only routes', () => {
  assert.equal(resolveRoute('GET', '/api/licenses', new URLSearchParams()).table, 'v_licenses_open');
  assert.equal(resolveRoute('GET', '/api/licenses', new URLSearchParams('open_only=1')).table, 'v_licenses_open');
  assert.equal(resolveRoute('GET', '/api/licenses', new URLSearchParams('open_only=0')).table, 'opportunities_license');
  assert.equal(resolveRoute('GET', '/api/projects', new URLSearchParams()).table, 'v_projects_open');
  assert.equal(resolveRoute('GET', '/api/pipeline', new URLSearchParams()).table, 'v_pipeline_6mo');
  assert.equal(resolveRoute('GET', '/api/sources', new URLSearchParams()).table, 'sources');
  assert.equal(resolveRoute('GET', '/api/me', new URLSearchParams()).kind, 'me');
  assert.equal(resolveRoute('GET', '/api/documents', new URLSearchParams('unique_id=SAM-seed0001')).table, 'documents');
  assert.equal(resolveRoute('GET', '/api/details', new URLSearchParams('unique_id=ZOOM-DR-900001')).table, 'opportunity_details');
  assert.equal(resolveRoute('POST', '/api/doc-link', new URLSearchParams()).kind, 'sign');
});

test('resolveRoute denies unknown paths, methods, extra params, RPC, and traversal', () => {
  const denied = [
    ['POST', '/api/licenses', ''],
    ['GET', '/api/doc-link', ''],
    ['PUT', '/api/me', ''],
    ['GET', '/api/rpc/ingest_batch', ''],
    ['GET', '/api/rpc', ''],
    ['POST', '/api/rpc/ingest_batch', ''],
    ['GET', '/api/licenses', 'select=*'],
    ['GET', '/api/licenses', 'status=eq.Won'],
    ['GET', '/api/licenses', 'open_only=0&foo=1'],
    ['GET', '/api/licenses', 'open_only=0&open_only=1'],
    ['GET', '/api/../secrets', ''],
    ['GET', '/api/licenses/../sources', ''],
    ['GET', '/api/%2e%2e/secrets', ''],
    ['GET', '/api/unknown', ''],
    ['GET', '/api/app_users', ''],
    ['GET', '/rest/v1/opportunities_license', ''],
    ['GET', '/api/documents', 'unique_id=SAM-seed0001&select=*'],
  ];
  for (const [method, pathname, query] of denied) {
    assert.equal(resolveRoute(method, pathname, new URLSearchParams(query)), null, `${method} ${pathname}?${query}`);
  }
});

test('documents require a safe unique_id', () => {
  assert.equal(isUniqueId('SAM-seed0001'), true);
  assert.equal(isUniqueId('ZOOM-DR-900001'), true);
  assert.equal(isUniqueId('V1-OPENAI-ACME'), true);
  for (const bad of ['', '../etc', 'a/b', 'a b', 'id;drop', '..', 'a..b', 'rpc(ingest)', 'x'.repeat(121)]) {
    assert.equal(isUniqueId(bad), false, bad);
  }
  const ok = resolveRoute('GET', '/api/documents', new URLSearchParams('unique_id=SAM-seed0001'));
  assert.equal(ok.uniqueId, 'SAM-seed0001');
  assert.equal(resolveRoute('GET', '/api/documents', new URLSearchParams()), null);
  assert.equal(resolveRoute('GET', '/api/documents', new URLSearchParams('unique_id=../etc')), null);
  assert.equal(resolveRoute('GET', '/api/details', new URLSearchParams('unique_id=..%2Fetc')), null);
  assert.equal(resolveRoute('GET', '/api/details', new URLSearchParams('unique_id=ZOOM-DR-900001')).uniqueId, 'ZOOM-DR-900001');
});

test('storage paths only match the template and reject traversal', () => {
  assert.equal(isSafeStoragePath('license/pricing/SAM-seed0001/v1/Price_Form.pdf'), true);
  assert.equal(isSafeStoragePath('project/solicitation/ZOOM-DR-900001/v12/file.docx'), true);
  assert.equal(isSafeStoragePath('license/other/X/v1/etc_passwd'), true);
  for (const bad of [
    '../license/pricing/A/v1/a.pdf',
    'license/pricing/SAM-seed0001/v1/../../etc/passwd',
    'license/pricing/SAM-seed0001/v1/..%2F..%2Fetc/passwd',
    '/license/pricing/SAM-seed0001/v1/a.pdf',
    'license/other/X/v{version}/file.pdf',
    'license/pricing/A/v0/a.pdf',
    'license\\pricing\\A\\v1\\a.pdf',
    'raw/license/pricing/A/v1/a.pdf',
    'license/notes/A/v1/a.pdf',
  ]) assert.equal(isSafeStoragePath(bad), false, bad);
});

test('assertionFromRequest reads the header and the CF_Authorization cookie', () => {
  const both = new Request('https://rfps.gjh-inc.com/api/me', {
    headers: { 'Cf-Access-Jwt-Assertion': 'header-token', cookie: 'CF_Authorization=cookie-token' },
  });
  assert.equal(assertionFromRequest(both), 'header-token');
  const cookie = new Request('https://rfps.gjh-inc.com/api/me', { headers: { cookie: 'theme=light; CF_Authorization=tok%3Dvalue' } });
  assert.equal(assertionFromRequest(cookie), 'tok=value');
  const blankHeader = new Request('https://rfps.gjh-inc.com/api/me', {
    headers: { 'Cf-Access-Jwt-Assertion': '   ', cookie: 'CF_Authorization=from-cookie' },
  });
  assert.equal(assertionFromRequest(blankHeader), 'from-cookie');
  assert.equal(assertionFromRequest(new Request('https://rfps.gjh-inc.com/api/me')), '');
});

test('verifyAccessJwt accepts a valid RS256 token', async () => {
  const token = signToken(claims({ email: 'Consult@gjh-inc.com', aud: ['test-aud'] }));
  let certs = 0;
  await withFetch(async (url) => {
    certs += 1;
    assert.equal(String(url), 'https://gjh-inc.cloudflareaccess.com/cdn-cgi/access/certs');
    return jwksResponse();
  }, async () => {
    const first = await verifyAccessJwt(token, baseEnv());
    const second = await verifyAccessJwt(token, baseEnv());
    assert.equal(first.email, 'consult@gjh-inc.com');
    assert.deepEqual(second, first);
    assert.equal(certs, 1);
    resetJwksCache();
    assert.equal((await verifyAccessJwt(token, baseEnv())).email, 'consult@gjh-inc.com');
    assert.equal(certs, 2);
  });
});

test('verifyAccessJwt rejects a bad signature, audience, issuer, expiry, or email', async () => {
  const now = Math.floor(Date.now() / 1000);
  await withFetch(async () => jwksResponse(), async () => {
    assert.equal(await verifyAccessJwt(flipSig(signToken(claims())), baseEnv()), null);
    assert.equal(await verifyAccessJwt(signToken(claims(), { alg: 'none' }), baseEnv()), null);
  });
  assert.equal(await verifyAccessJwt(signToken(claims({ aud: 'other-aud' })), baseEnv()), null);
  assert.equal(await verifyAccessJwt(signToken(claims()), baseEnv({ CF_ACCESS_AUD: '' })), null);
  assert.equal(await verifyAccessJwt(signToken(claims({ iss: 'https://other.cloudflareaccess.com' })), baseEnv()), null);
  assert.equal(await verifyAccessJwt(signToken(claims({ iss: 'https://gjh-inc.cloudflareaccess.com/' })), baseEnv()), null);
  assert.equal(await verifyAccessJwt(signToken(claims()), baseEnv({ CF_ACCESS_TEAM_DOMAIN: 'https://evil.example/certs' })), null);
  assert.equal(await verifyAccessJwt(signToken(claims()), baseEnv({ CF_ACCESS_TEAM_DOMAIN: 'evil.example' })), null);
  assert.equal(await verifyAccessJwt(signToken(claims({ exp: now - 3600 })), baseEnv()), null);
  const { exp, ...noExp } = claims();
  assert.equal(await verifyAccessJwt(signToken(noExp), baseEnv()), null);
  assert.equal(exp > now, true);
  const { email, ...noEmail } = claims();
  assert.equal(await verifyAccessJwt(signToken(noEmail), baseEnv()), null);
  assert.equal(await verifyAccessJwt(signToken(claims({ email: '' })), baseEnv()), null);
  assert.equal(await verifyAccessJwt(signToken(claims({ email: 'not-an-email' })), baseEnv()), null);
  assert.equal(email, 'consult@gjh-inc.com');
});

test('handleApiRequest returns 401 with no token', async () => {
  await withFetch(async () => { throw new Error('should not fetch'); }, async () => {
    const me = await callApi('/api/me');
    assert.equal(me.status, 401);
    assert.deepEqual(await me.json(), { error: 'Sign-in required' });
    const licenses = await callApi('/api/licenses');
    assert.equal(licenses.status, 401);
    assert.deepEqual(await licenses.json(), { error: 'Sign-in required' });
  });
});

test('handleApiRequest returns 403 for a non-allowlisted email', async () => {
  const token = signToken(claims({ email: 'stranger@example.com' }));
  const urls = [];
  await withFetch(async (url) => {
    urls.push(String(url));
    return jwksResponse();
  }, async () => {
    const res = await callApi('/api/licenses', { token });
    assert.equal(res.status, 403);
    assert.deepEqual(await res.json(), { error: 'Email not allowlisted' });
    assert.ok(urls.length >= 1);
    assert.ok(urls.every((url) => url.includes('/cdn-cgi/access/certs')));
    assert.ok(!urls.some((url) => url.includes('app_users') || url.includes('/rest/')));
  });
});

test('handleApiRequest returns 200 and role viewer from /api/me', async () => {
  const token = signToken(claims({ email: 'George@gjh-inc.com' }));
  const urls = [];
  await withFetch(async (url) => {
    urls.push(String(url));
    return jwksResponse();
  }, async () => {
    const res = await callApi('/api/me', { token });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { email: 'george@gjh-inc.com', role: 'viewer' });
    assert.ok(urls.every((url) => !url.includes('supabase.co')));
  });
});

test('handleApiRequest uses a whitelist SELECT and no extra filters', async () => {
  const token = signToken(claims());
  const seen = [];
  await withFetch(async (url, opts) => {
    const href = String(url);
    if (href.includes('/cdn-cgi/access/certs')) return jwksResponse();
    seen.push({ url: new URL(href), opts });
    if (href.includes('/storage/v1/object/sign/')) {
      return Response.json({ signedURL: '/object/sign/rfp-docs/license/pricing/SAM-seed0001/v1/Price_Form.pdf?token=short' });
    }
    return Response.json([{ unique_id: 'SAM-seed0001' }]);
  }, async () => {
    const open = await callApi('/api/licenses', { token });
    assert.equal(open.status, 200);
    assert.deepEqual(await open.json(), [{ unique_id: 'SAM-seed0001' }]);
    assert.equal(seen[0].url.pathname, '/rest/v1/v_licenses_open');
    assert.equal(seen[0].url.searchParams.get('select'), LICENSES_SELECT);
    assert.deepEqual([...seen[0].url.searchParams.keys()].sort(), ['limit', 'order', 'select']);
    assert.equal(seen[0].opts.headers.apikey, 'test-service-key-not-real');
    assert.equal(seen[0].opts.headers.Authorization, 'Bearer test-service-key-not-real');
    assert.equal(seen[0].opts.headers['Accept-Profile'], 'rfps');
    assert.equal(seen[0].url.href.includes('test-service-key-not-real'), false);
    assert.equal(seen[0].url.href.includes('app_users'), false);
    assert.equal(seen[0].url.pathname.includes('rpc'), false);

    seen.length = 0;
    const all = await callApi('/api/licenses?open_only=0', { token });
    assert.equal(all.status, 200);
    assert.equal(seen[0].url.pathname, '/rest/v1/opportunities_license');
    assert.equal(seen[0].url.searchParams.get('select'), LICENSES_SELECT);
    assert.equal(seen[0].url.searchParams.has('status'), false);

    const lists = [
      ['/api/projects', '/rest/v1/v_projects_open', PROJECTS_SELECT],
      ['/api/pipeline', '/rest/v1/v_pipeline_6mo', PIPELINE_SELECT],
      ['/api/sources', '/rest/v1/sources', SOURCES_SELECT],
    ];
    for (const [pathname, table, select] of lists) {
      seen.length = 0;
      const res = await callApi(pathname, { token });
      assert.equal(res.status, 200, pathname);
      assert.equal(seen[0].url.pathname, table);
      assert.equal(seen[0].url.searchParams.get('select'), select);
      assert.equal(seen[0].url.searchParams.get('select').includes('raw'), false);
      assert.equal(seen[0].url.searchParams.get('select').includes('config'), false);
      assert.equal(seen[0].url.searchParams.has('unique_id'), false);
    }

    seen.length = 0;
    const docs = await callApi('/api/documents?unique_id=SAM-seed0001', { token });
    assert.equal(docs.status, 200);
    assert.equal(seen[0].url.pathname, '/rest/v1/documents');
    assert.equal(seen[0].url.searchParams.get('unique_id'), 'eq.SAM-seed0001');
    assert.equal(seen[0].url.searchParams.get('select'), DOCUMENTS_SELECT);
    assert.deepEqual([...seen[0].url.searchParams.keys()].sort(), ['limit', 'order', 'select', 'unique_id']);

    const before = seen.length;
    assert.equal((await callApi('/api/licenses?open_only=0&status=eq.Won', { token })).status, 404);
    assert.equal((await callApi('/api/licenses?select=*', { token })).status, 404);
    assert.equal((await callApi('/api/rpc/ingest_batch', { token })).status, 404);
    assert.equal(seen.length, before);

    const missing = await callApi('/api/licenses', { token, env: baseEnv({ SUPABASE_SERVICE_ROLE_KEY: '' }) });
    assert.equal(missing.status, 503);
    assert.deepEqual(await missing.json(), { error: 'Data API is not configured' });
    const placeholder = await callApi('/api/projects', { token, env: baseEnv({ SUPABASE_SERVICE_ROLE_KEY: 'replace-in-local-secret-file-only' }) });
    assert.equal(placeholder.status, 503);
    const me = await callApi('/api/me', { token, env: baseEnv({ SUPABASE_SERVICE_ROLE_KEY: '' }) });
    assert.equal(me.status, 200);

    assert.equal((await callApi('/api/doc-link', { method: 'POST', token, body: { path: 'license/pricing/SAM-seed0001/v1/../../etc/passwd' } })).status, 400);
    seen.length = 0;
    const link = await callApi('/api/doc-link', { method: 'POST', token, body: { path: 'license/pricing/SAM-seed0001/v1/Price_Form.pdf' } });
    assert.equal(link.status, 200);
    const linked = await link.json();
    assert.equal(linked.url.startsWith('https://ocfumwfeqccdwoawqlmg.supabase.co/storage/v1/object/sign/'), true);
    assert.equal(linked.url.includes('test-service-key-not-real'), false);
    assert.equal(seen[0].url.pathname.includes('/rpc/'), false);
  });
});
