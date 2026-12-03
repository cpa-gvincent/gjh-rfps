import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAuthCallback, stripAuthCallbackUrl, userFromAccessToken } from '../site/auth-callback.js';

// Short signature so scan-secrets.mjs does not treat this as a real JWT.
function fakeJwt(payload) {
  const h = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${h}.${p}.sig`;
}

test('plain location is none', () => {
  assert.deepEqual(parseAuthCallback({ hash: '', search: '' }), { kind: 'none' });
  assert.deepEqual(parseAuthCallback({ hash: '#section', search: '?tab=licenses' }), { kind: 'none' });
  assert.deepEqual(parseAuthCallback({}), { kind: 'none' });
});

test('implicit invite hash becomes a session and is stripped from the URL', () => {
  const token = fakeJwt({ sub: 'user-1', email: 'consult@gjh-inc.com', role: 'authenticated' });
  const loc = {
    hash: `#access_token=${token}&refresh_token=rt-1&expires_in=3600&token_type=bearer&type=invite`,
    search: '',
  };
  const got = parseAuthCallback(loc);
  assert.equal(got.kind, 'session');
  assert.equal(got.session.access_token, token);
  assert.equal(got.session.refresh_token, 'rt-1');
  assert.equal(got.session.expires_in, 3600);
  assert.equal(got.session.token_type, 'bearer');
  assert.equal(got.session.user.email, 'consult@gjh-inc.com');
  assert.equal(got.session.user.id, 'user-1');
  assert.equal(
    stripAuthCallbackUrl(`https://rfps.gjh-inc.com/${loc.hash}`),
    '/',
  );
});

test('magic-link hash is accepted the same way as invite', () => {
  const token = fakeJwt({ email: 'jasmine@gjh-inc.com' });
  const got = parseAuthCallback({ hash: `#access_token=${token}&type=magiclink`, search: '' });
  assert.equal(got.kind, 'session');
  assert.equal(got.session.user.email, 'jasmine@gjh-inc.com');
});

test('token_hash and type in the query need a verify call', () => {
  const got = parseAuthCallback({ hash: '', search: '?token_hash=abc123hash&type=invite' });
  assert.deepEqual(got, { kind: 'verify', type: 'invite', token_hash: 'abc123hash' });
  assert.equal(stripAuthCallbackUrl('https://rfps.gjh-inc.com/?token_hash=abc123hash&type=invite'), '/');
});

test('token_hash and type may also arrive in the hash', () => {
  const got = parseAuthCallback({ hash: '#token_hash=xyz&type=magiclink', search: '' });
  assert.deepEqual(got, { kind: 'verify', type: 'magiclink', token_hash: 'xyz' });
});

test('token_hash without type defaults to email', () => {
  const got = parseAuthCallback({ hash: '', search: '?token_hash=onlyhash' });
  assert.deepEqual(got, { kind: 'verify', type: 'email', token_hash: 'onlyhash' });
});

test('hash tokens win over a leftover query type', () => {
  const token = fakeJwt({ email: 'consult@gjh-inc.com' });
  const got = parseAuthCallback({ hash: `#access_token=${token}&refresh_token=rt`, search: '?type=invite' });
  assert.equal(got.kind, 'session');
  assert.equal(got.session.refresh_token, 'rt');
});

test('error_description in the hash is shown as readable text', () => {
  const got = parseAuthCallback({
    hash: '#error=access_denied&error_description=Email%20link%20is%20invalid%20or%20has%20expired',
    search: '',
  });
  assert.deepEqual(got, { kind: 'error', message: 'Email link is invalid or has expired' });
});

test('plus-encoded error_description in the query is decoded', () => {
  const got = parseAuthCallback({ hash: '', search: '?error=server_error&error_description=Signups+not+allowed' });
  assert.equal(got.kind, 'error');
  assert.equal(got.message, 'Signups not allowed');
});

test('error takes precedence over tokens', () => {
  const got = parseAuthCallback({
    hash: '#error=access_denied&error_description=Denied&access_token=should-ignore',
    search: '',
  });
  assert.equal(got.kind, 'error');
  assert.equal(got.message, 'Denied');
});

test('userFromAccessToken reads email and ignores malformed tokens', () => {
  assert.equal(userFromAccessToken('not-a-jwt'), undefined);
  assert.equal(userFromAccessToken(''), undefined);
  const token = fakeJwt({ email: 'consult@gjh-inc.com', user_metadata: { email: 'other@x' } });
  assert.equal(userFromAccessToken(token).email, 'consult@gjh-inc.com');
  const viaMeta = fakeJwt({ sub: 'u2', user_metadata: { email: 'jasmine@gjh-inc.com' } });
  assert.equal(userFromAccessToken(viaMeta).email, 'jasmine@gjh-inc.com');
});

test('stripAuthCallbackUrl keeps unrelated query and path', () => {
  const href = 'https://rfps.gjh-inc.com/app?tab=sources&token_hash=abc&type=invite#keep-me';
  assert.equal(stripAuthCallbackUrl(href), '/app?tab=sources#keep-me');
});

test('stripAuthCallbackUrl clears only auth keys from a mixed hash', () => {
  const href = 'https://rfps.gjh-inc.com/#access_token=aaa&refresh_token=bbb&section=licenses';
  assert.equal(stripAuthCallbackUrl(href), '/#section=licenses');
});
