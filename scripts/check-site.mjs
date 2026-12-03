#!/usr/bin/env node
// Static checks for site/ (run by npm test): required files, no secrets, CSP allows only our Supabase origin, no innerHTML.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const SITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'site');
const fail = []; const read = (f) => fs.readFileSync(path.join(SITE, f), 'utf8');
for (const f of ['index.html', 'app.js', 'auth-callback.js', 'config.js', 'styles.css', '_headers']) if (!fs.existsSync(path.join(SITE, f))) fail.push('missing site/' + f);
const all = fs.readdirSync(SITE).map((f) => [f, read(f)]);
for (const [f, s] of all) {
  if (/service_role|sb_secret_|SUPABASE_SERVICE_KEY\s*[:=]/i.test(s) && f !== 'config.js') fail.push(`${f}: references a service/secret key`);
  for (const jwt of s.match(/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/g) || []) {
    try { const p = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString()); if (p.role !== 'anon') fail.push(`${f}: JWT with role ${p.role}`); } catch { fail.push(`${f}: unparseable JWT-like string`); }
  }
  if (/sb_secret_/.test(s)) fail.push(`${f}: sb_secret_ key`);
}
const cfg = read('config.js'); const url = (cfg.match(/supabaseUrl:\s*'([^']+)'/) || [])[1];
if (!url || !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(url)) fail.push('config.js: supabaseUrl must be https://<ref>.supabase.co');
const csp = (read('_headers').match(/Content-Security-Policy:\s*(.+)/) || [])[1] || '';
if (!csp.includes(`connect-src 'self' ${url}`)) fail.push('_headers: CSP connect-src must allow exactly the configured Supabase URL');
if (/unsafe-inline|unsafe-eval/.test(csp.replace(/style-src[^;]*;/, ''))) fail.push('_headers: unsafe script policy');
if (/\.innerHTML\s*=|insertAdjacentHTML|document\.write/.test(read('app.js'))) fail.push('app.js: HTML injection sink');
if (!/data-tab="sources"/.test(read('index.html'))) fail.push('index.html: missing Sources tab');
if (!/sources\?select=/.test(read('app.js'))) fail.push('app.js: Sources view must query rfps.sources');
if (/password|passwd|\bPIN\s*:/i.test(read('app.js') + read('index.html') + read('config.js'))) fail.push('site: must not mention password/PIN values');
if (!/Open listing/.test(read('app.js')) || !/Register \/ log in/.test(read('app.js'))) fail.push('app.js: Sources view needs Open listing and Register / log in links');
if (!/parseAuthCallback/.test(read('app.js')) || !/token_hash/.test(read('auth-callback.js'))) fail.push('site: must handle invite/magic-link hash and token_hash callbacks');
const appJs = read('app.js'); const index = read('index.html');
if (!/Admin sign-in/.test(appJs) || !/Admin sign-in/.test(index)) fail.push('site: missing Admin sign-in');
if (!/\/api\/me/.test(appJs) || !/apiViewer/.test(appJs)) fail.push('app.js: viewer API (/api/me, apiViewer) missing');
if (!/id="admin-signin-toggle"/.test(index) || !/id="admin-signin"/.test(index)) fail.push('index.html: admin sign-in control missing');
if (!/admin-signin-toggle/.test(appJs) || !/getElementById\('admin-signin'\)|\$\('admin-signin'\)/.test(appJs)) fail.push('app.js: admin sign-in control missing');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const rel of ['functions/api/[[path]].js', 'lib/viewer-api.mjs']) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) { fail.push('missing ' + rel); continue; }
  const src = fs.readFileSync(full, 'utf8');
  if (/sb_secret_/.test(src)) fail.push(rel + ': sb_secret_ key');
  if (/eyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}/.test(src)) fail.push(rel + ': JWT-looking string');
}
if (fail.length) { console.error('check-site FAILED:\n- ' + fail.join('\n- ')); process.exit(1); }
console.log('check-site ok');
