// Pure URL parsing for Supabase Auth redirects (invite, magic link, recovery).
// The invite/magic-link email is a LINK, not a 6-digit code. Clicking it lands on
// this site with tokens in the hash or ?token_hash=&type= in the query; the
// app must turn those into a session. No secrets belong in this file.

const AUTH_KEYS = new Set([
  'access_token', 'refresh_token', 'expires_in', 'expires_at', 'token_type',
  'type', 'token_hash', 'token', 'error', 'error_code', 'error_description',
  'error_uri', 'provider_token', 'provider_refresh_token',
]);

function paramsFrom(qs) {
  const out = {};
  if (!qs) return out;
  const sp = new URLSearchParams(qs);
  for (const [k, v] of sp.entries()) {
    if (v !== '' && out[k] == null) out[k] = v;
  }
  return out;
}

function decodeMsg(raw) {
  const s = String(raw);
  try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; }
}

function base64UrlDecode(seg) {
  const pad = String(seg).replace(/-/g, '+').replace(/_/g, '/');
  const b64 = pad + '='.repeat((4 - (pad.length % 4)) % 4);
  if (typeof Buffer !== 'undefined') return Buffer.from(b64, 'base64').toString('utf8');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

/** Decode the JWT payload for display only (email). Not a signature check. */
export function userFromAccessToken(token) {
  if (!token || typeof token !== 'string') return undefined;
  const parts = token.split('.');
  if (parts.length < 2) return undefined;
  try {
    const json = JSON.parse(base64UrlDecode(parts[1]));
    const email = json.email || json.user_metadata?.email;
    if (!email && !json.sub) return undefined;
    const user = {};
    if (json.sub) user.id = json.sub;
    if (email) user.email = email;
    if (json.role) user.role = json.role;
    return user;
  } catch { return undefined; }
}

function sessionFromParams(p) {
  const expiresIn = p.expires_in ? Number(p.expires_in) : undefined;
  const expiresAt = p.expires_at ? Number(p.expires_at) : undefined;
  const session = {
    access_token: p.access_token,
    token_type: p.token_type || 'bearer',
    user: userFromAccessToken(p.access_token),
  };
  if (p.refresh_token) session.refresh_token = p.refresh_token;
  if (Number.isFinite(expiresIn)) session.expires_in = expiresIn;
  if (Number.isFinite(expiresAt)) session.expires_at = expiresAt;
  return session;
}

/**
 * Parse window.location (or { hash, search }) into an auth action.
 * @returns {{kind:'none'}|{kind:'error',message:string}|{kind:'session',session:object}|{kind:'verify',type:string,token_hash:string}}
 */
export function parseAuthCallback(loc = {}) {
  const hash = paramsFrom(String(loc.hash || '').replace(/^#/, ''));
  const search = paramsFrom(String(loc.search || '').replace(/^\?/, ''));
  const p = { ...search, ...hash };

  const err = p.error_description || p.error;
  if (err) return { kind: 'error', message: decodeMsg(err) };

  if (p.access_token) return { kind: 'session', session: sessionFromParams(p) };

  if (p.token_hash) return { kind: 'verify', type: p.type || 'email', token_hash: p.token_hash };

  return { kind: 'none' };
}

/** Same-origin path+search+hash with Supabase auth params removed, for history.replaceState. */
export function stripAuthCallbackUrl(href, base = 'https://rfps.gjh-inc.com') {
  const u = new URL(href, base);
  for (const k of [...u.searchParams.keys()]) if (AUTH_KEYS.has(k)) u.searchParams.delete(k);
  if (u.hash) {
    const raw = u.hash.replace(/^#/, '');
    const hp = new URLSearchParams(raw);
    if ([...hp.keys()].some((k) => AUTH_KEYS.has(k))) {
      for (const k of [...hp.keys()]) if (AUTH_KEYS.has(k)) hp.delete(k);
      const leftover = hp.toString();
      u.hash = leftover ? leftover : '';
    }
  }
  return u.pathname + u.search + u.hash;
}

export const AUTH_CALLBACK_KEYS = AUTH_KEYS;
