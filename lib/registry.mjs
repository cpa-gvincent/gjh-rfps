// lib/registry.mjs — loads config/, sources/, partners/ into one REGISTRY object and validates it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const dirJson = (d) => fs.readdirSync(path.join(ROOT, d)).filter((f) => f.endsWith('.json')).sort().map((f) => readJson(path.join(ROOT, d, f)));
export function loadRegistry() {
  const pipeline = readJson(path.join(ROOT, 'config', 'pipeline.json'));
  const tracks = Object.fromEntries(dirJson('config/tracks').map((t) => [t.id, t]));
  const partners = Object.fromEntries(dirJson('partners').map((p) => [p.id, p]));
  const sources = dirJson('sources');
  const mailboxes = fs.existsSync(path.join(ROOT, 'config/mailboxes')) ? dirJson('config/mailboxes') : [];
  const sites = ['sources/sites', 'sources/portals'].flatMap((d) => (fs.existsSync(path.join(ROOT, d)) ? dirJson(d) : []));   // generated website monitors + registered vendor portals (e.g. PlanetBids); kept out of the n8n bundle
  return { pipeline, tracks, partners, sources, mailboxes, sites };
}
const SOURCE_TYPES = ['email_pattern', 'api', 'rss', 'scrape'];
export const AUTH_METHODS = ['none', 'form', 'sso', 'api_key', 'oauth'];
export const FETCH_MODES = ['email', 'api', 'rss', 'export', 'browser', 'page'];
export const AUTOMATION = ['allowed', 'alerts_only', 'export_only', 'prohibited', 'unknown'];
export const MAILBOX_PROVIDERS = ['gmail', 'imap', 'outlook'];
const CRED_REF_RE = /^(n8n|vault|gh|env):[A-Za-z0-9 _.@:\/()-]{1,100}$/;
// Reject anything that looks like a secret value anywhere in a config object (credentials are referenced by NAME only).
const SECRET_KEY_RE = /^(password|passwd|secret|client_secret|api_key_value|token|access_token|refresh_token|private_key)$/i;
const SECRET_VAL_RE = /(sb_secret_|sk-[A-Za-z0-9]{16,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|-----BEGIN|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|xox[bp]-)/;
export function secretFindings(obj, where = '') {
  const out = [];
  const walk = (v, p) => {
    if (v && typeof v === 'object') { for (const [k, x] of Object.entries(v)) { if (SECRET_KEY_RE.test(k) && typeof x === 'string' && x) out.push(`${where}${p}.${k}: secret-looking key holds a value`); walk(x, `${p}.${k}`); } }
    else if (typeof v === 'string' && SECRET_VAL_RE.test(v)) out.push(`${where}${p}: secret-looking value`);
  };
  walk(obj, ''); return out;
}
export function validateSourceAccess(s) {
  const errs = []; const a = s.auth, f = s.fetch, t = s.terms;
  if (a) {
    if (!AUTH_METHODS.includes(a.method)) errs.push(`source ${s.id}: auth.method ${a.method} not in ${AUTH_METHODS}`);
    if (a.method !== 'none' && !CRED_REF_RE.test(a.credential_ref || '')) errs.push(`source ${s.id}: auth.credential_ref must be a reference like "n8n:<name>", "vault:<name>" or "gh:<SECRET_NAME>"`);
    if ('mfa' in a && typeof a.mfa !== 'boolean') errs.push(`source ${s.id}: auth.mfa must be boolean`);
  }
  if (f) {
    if (!FETCH_MODES.includes(f.mode)) errs.push(`source ${s.id}: fetch.mode ${f.mode} not in ${FETCH_MODES}`);
    for (const m of f.fallback_modes || []) if (!FETCH_MODES.includes(m)) errs.push(`source ${s.id}: fetch.fallback_modes ${m}`);
  }
  if (t && !AUTOMATION.includes(t.automation)) errs.push(`source ${s.id}: terms.automation ${t.automation} not in ${AUTOMATION}`);
  const modes = f ? [f.mode].concat(f.fallback_modes || []) : [];
  if (modes.includes('browser') && s.enabled !== false && !(t && t.automation === 'allowed')) errs.push(`source ${s.id}: browser fetch requires terms.automation = allowed (reviewed)`);
  if (t && t.automation === 'prohibited' && s.enabled !== false && f && f.mode !== 'email') errs.push(`source ${s.id}: automation prohibited; only email alerts allowed`);
  return errs.concat(secretFindings(s, `source ${s.id}`));
}
export function validateSites(R) {
  const errs = []; const ids = new Set(R.sources.map((x) => x.id)); const pi = R.pipeline.portal_identity || {}; const ref = pi.credential_ref; const perPlatform = pi.platform_credentials || {};
  if (!ref || !CRED_REF_RE.test(ref)) errs.push('pipeline.portal_identity.credential_ref must be a reference like vault:<name>');
  for (const [pl, v] of Object.entries(perPlatform)) if (!v || !CRED_REF_RE.test(v.credential_ref || '')) errs.push(`pipeline.portal_identity.platform_credentials.${pl}.credential_ref must be a reference like vault:<name>`);
  for (const s of R.sites || []) {
    if (s.schema !== 'gjh.source.v1') errs.push(`site ${s.id}: schema`);
    if (!/^site_[a-z0-9_]+$/.test(s.id || '') || ids.has(s.id)) errs.push(`site ${s.id}: bad or duplicate id`); ids.add(s.id);
    if (s.type !== 'scrape' || !R.tracks[s.track]) errs.push(`site ${s.id}: type/track`);
    if (!/^https?:\/\//.test(s.url || '')) errs.push(`site ${s.id}: url`);
    if (s.fetch && s.fetch.mode !== 'page') errs.push(`site ${s.id}: sites use fetch.mode page (browser/api sources belong in sources/*.json)`);
    // one credential NAME per platform under the single GJH vendor identity: the platform's own ref if one is declared, else the shared default
    const want = (s.site && perPlatform[s.site.platform] && perPlatform[s.site.platform].credential_ref) || ref;
    if (s.auth && s.auth.method !== 'none' && s.auth.credential_ref !== want) errs.push(`site ${s.id}: login sites must use the credential ${want}`);
    if (s.enabled !== false && s.monitor && !['working', 'redirected'].includes(s.monitor.health)) errs.push(`site ${s.id}: only working/redirected sites may be enabled`);
    if (s.enabled !== false && s.terms && s.terms.automation === 'prohibited') errs.push(`site ${s.id}: prohibited by robots/terms but enabled`);
    errs.push(...validateSourceAccess({ ...s, parser: s.parser || 'none' }));
  }
  return errs;
}
export function validateMailbox(m, R) {
  const errs = []; const id = m.id || '?';
  if (m.schema !== 'gjh.mailbox.v1') errs.push(`mailbox ${id}: schema must be gjh.mailbox.v1`);
  if (!/^[a-z0-9_]+$/.test(m.id || '')) errs.push(`mailbox ${id}: id must be [a-z0-9_]+`);
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(m.address || '')) errs.push(`mailbox ${id}: bad address`);
  if (!MAILBOX_PROVIDERS.includes(m.provider)) errs.push(`mailbox ${id}: provider ${m.provider} not in ${MAILBOX_PROVIDERS}`);
  if (!['active', 'pending', 'disabled'].includes(m.status)) errs.push(`mailbox ${id}: status`);
  if (!CRED_REF_RE.test(m.credential_ref || '')) errs.push(`mailbox ${id}: credential_ref must be a reference (n8n:/gh:/vault:)`);
  const intakes = new Set(R.sources.map((s) => s.intake).filter(Boolean));
  for (const i of (m.feeds && m.feeds.intakes) || []) if (!intakes.has(i)) errs.push(`mailbox ${id}: unknown intake ${i}`);
  for (const sid of (m.feeds && m.feeds.sources) || []) if (!R.sources.some((s) => s.id === sid)) errs.push(`mailbox ${id}: unknown source ${sid}`);
  if (!((m.feeds && (m.feeds.intakes || []).length) || (m.feeds && (m.feeds.sources || []).length))) errs.push(`mailbox ${id}: feeds nothing`);
  if (!(m.schedule && m.schedule.every_minutes >= 5)) errs.push(`mailbox ${id}: schedule.every_minutes >= 5`);
  return errs.concat(secretFindings(m, `mailbox ${id}`));
}
export function validateRegistry(R) {
  const errs = [];
  const ids = new Set();
  for (const t of Object.values(R.tracks)) {
    for (const k of ['id', 'sheet_tab', 'columns', 'statuses', 'thresholds', 'scoring']) if (!(k in t)) errs.push(`track ${t.id}: missing ${k}`);
    if (!t.columns.includes('UniqueID')) errs.push(`track ${t.id}: columns must include UniqueID`);
    const wsum = Object.values(t.scoring.weights).reduce((a, b) => a + b, 0); if (wsum !== 100) errs.push(`track ${t.id}: scoring weights sum ${wsum} != 100`);
  }
  for (const s of R.sources) {
    if (s.schema !== 'gjh.source.v1') errs.push(`source ${s.id}: schema must be gjh.source.v1`);
    if (!s.id || ids.has(s.id)) errs.push(`source ${s.id}: missing or duplicate id`); ids.add(s.id);
    if (!SOURCE_TYPES.includes(s.type)) errs.push(`source ${s.id}: type ${s.type} not in ${SOURCE_TYPES}`);
    if (!R.tracks[s.track]) errs.push(`source ${s.id}: unknown track ${s.track}`);
    if (s.partner && !R.partners[s.partner]) errs.push(`source ${s.id}: unknown partner ${s.partner}`);
    if (s.type === 'email_pattern' && s.enabled !== false && !(s.match && (s.match.senders || []).length)) errs.push(`source ${s.id}: email_pattern needs match.senders`);
    if (s.enabled !== false && !s.parser) errs.push(`source ${s.id}: enabled source needs a parser`);
    for (const k of ['subject_re', 'subject_exclude_re']) if (s.match && s.match[k]) { try { new RegExp(s.match[k]); } catch (e) { errs.push(`source ${s.id}: bad ${k}`); } }
  }
  for (const s of R.sources) errs.push(...validateSourceAccess(s));
  const addrs = new Set();
  for (const m of R.mailboxes || []) { errs.push(...validateMailbox(m, R)); if (addrs.has(m.address)) errs.push(`mailbox ${m.id}: duplicate address`); addrs.add(m.address); }
  errs.push(...secretFindings(R.pipeline, 'pipeline'));
  errs.push(...validateSites(R));
  for (const p of Object.values(R.partners)) if (p.schema !== 'gjh.partner.v1') errs.push(`partner ${p.id}: schema`);
  return errs;
}
