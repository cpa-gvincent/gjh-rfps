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
  return { pipeline, tracks, partners, sources };
}
const SOURCE_TYPES = ['email_pattern', 'api', 'rss', 'scrape'];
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
  for (const p of Object.values(R.partners)) if (p.schema !== 'gjh.partner.v1') errs.push(`partner ${p.id}: schema`);
  return errs;
}
