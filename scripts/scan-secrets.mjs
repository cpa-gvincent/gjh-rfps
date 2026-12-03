#!/usr/bin/env node
// Secret scan over git-tracked (or staged) files. Exit 1 on any finding. Used in npm test and before every push.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\n').filter((f) => f && fs.existsSync(f) && fs.statSync(f).isFile());
const RULES = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['JWT (non-anon)', /eyJ[\w-]{10,}\.[\w-]{20,}\.[\w-]{10,}/],
  ['Supabase secret key', /sb_secret_[A-Za-z0-9_-]{10,}/],
  ['GitHub token', /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}/],
  ['Slack token', /\bxox[abpr]-[A-Za-z0-9-]{10,}/],
  ['AWS key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['ClickUp token', /\bpk_\d{5,}_[A-Z0-9]{20,}/],
  ['Cloudflare token assignment', /CLOUDFLARE_API_TOKEN\s*=\s*['"]?[A-Za-z0-9_-]{30,}/],
  ['n8n API key assignment', /X-N8N-API-KEY['"]?\s*[:=]\s*['"][A-Za-z0-9._-]{20,}/i],
  ['postgres URL with password', /postgres(?:ql)?:\/\/[^:\s]+:[^@\s]{6,}@/],
];
const SKIP = /(^|\/)(package-lock\.json|node_modules\/)/;
const hits = [];
for (const f of files) {
  if (SKIP.test(f) || f === 'scripts/scan-secrets.mjs') continue;
  const s = fs.readFileSync(f, 'utf8');
  for (const [name, rx] of RULES) { const m = s.match(rx); if (m) hits.push(`${f}: ${name}`); }
  if (/^secrets\/|\.env($|\.)|\.dev\.vars$|^data\//.test(f)) hits.push(`${f}: file must not be tracked`);
}
if (hits.length) { console.error('scan-secrets FAILED:\n- ' + hits.join('\n- ')); process.exit(1); }
console.log(`scan-secrets ok (${files.length} files)`);
