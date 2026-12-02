// core/85_documents.js — document classification by category, storage paths, dedupe, and message -> document plans.
// Plain JS (n8n-portable). Categories mirror rfps.doc_category (supabase/migrations/0003_documents_pipeline.sql).
const DOC_CATEGORIES = ['solicitation', 'amendment', 'q_and_a', 'pricing', 'specs_sow', 'forms_certs', 'submission', 'award', 'correspondence', 'other'];
const DOC_RULES = [   // ordered: first match wins
  ['award', /\b(notice of (intent to )?award|intent to award|award(ed)? (notice|letter|recommendation)|bid tab(ulation)?s?|tabulation)\b/i],
  ['amendment', /\b(amendment|addend(um|a)|modification|mod\s?\d+|revised|revision\s?\d*)\b/i],
  ['q_and_a', /(\bq\s?&\s?a\b|\bq and a\b|questions? (and|&) answers?|clarification|pre-?bid (meeting|conference) (minutes|notes)|\brfi responses?\b)/i],
  ['pricing', /\b(pric(e|ing)|cost proposal|rate (sheet|card)|fee schedule|bid (sheet|schedule)|schedule of (values|prices))\b/i],
  ['specs_sow', /\b(sow|scope of (work|services)|statement of work|specifications?|specs|technical requirements|drawings|plans and specs)\b/i],
  ['forms_certs', /\b(forms?|certificat(e|ion)s?|affidavit|w[- ]?9|insurance|bond|disclosure|non-?collusion|e-?verify|vendor (registration|application))\b/i],
  ['submission', /\b(our (proposal|response|submission)|gjh[ _-]?(proposal|response|submittal)|submittal|submission confirmation|receipt of (bid|proposal))\b/i],
  ['solicitation', /\b(rfp|rfq|rfi|ifb|itb|rfs|solicitation|invitation (to|for) bids?|request for (proposals?|quotes?|quotations?|information|qualifications)|bid (document|package)s?|tender)\b/i],
  ['correspondence', /\b(letter|memo|correspondence|e-?mail|message)\b|\.(eml|msg)$/i],
];
function classifyDocument(d) {
  d = d || {};
  const fname = String(d.filename || '').replace(/[_\-.]+/g, ' ');
  if (/^message\/rfc822/i.test(d.mime || '') || /\.(eml|msg)$/i.test(d.filename || '')) return { category: 'correspondence', basis: 'mime' };
  const tries = [['filename', fname], ['content', String(d.text || '').slice(0, 3000)], ['subject', String(d.subject || '')]];
  for (const [basis, s] of tries) { if (!s) continue; for (const [cat, rx] of DOC_RULES) if (rx.test(s)) return { category: cat, basis }; }
  return { category: 'other', basis: 'default' };
}
function safeFilename(name) {
  const s = String(name || 'document').normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').replace(/^\.+/, '').slice(0, 120);
  return s || 'document';
}
function storagePath(doc, template) {
  const t = template || ((REGISTRY.pipeline.documents || {}).path_template) || '{track}/{category}/{unique_id}/v{version}/{filename}';
  return t.replace('{track}', doc.track).replace('{category}', doc.category).replace('{unique_id}', String(doc.unique_id).replace(/[^\w.\-]+/g, '_'))
    .replace('{filename}', safeFilename(doc.filename)).replace('{version}', doc.version == null ? '{version}' : String(doc.version));
}
function dedupeDocuments(docs, seen) {   // seen: optional array of known sha256 / url keys
  const keys = new Set(seen || []); const out = []; const dupes = [];
  for (const d of docs || []) {
    const k = d.sha256 ? 'sha:' + d.unique_id + ':' + d.sha256 : d.source_url ? 'url:' + d.unique_id + ':' + d.source_url : null;
    if (k && keys.has(k)) { dupes.push(d); continue; }
    if (k) keys.add(k); out.push(d);
  }
  return { docs: out, duplicates: dupes };
}
const DOC_LINK_RE = /https?:\/\/[^\s"'<>)]+?\.(?:pdf|docx?|xlsx?|zip|pptx?)(?:\?[^\s"'<>)]*)?(?=[\s"'<>)]|$)/gi;
// msg: raw message json; attachments: [{filename, mime, size, sha256}]. Returns upload/link plans tied to the opportunity the message maps to.
function documentsForMessage(msg, attachments, opts) {
  opts = opts || {};
  const c = toMsgCtx(msg);
  const r = routeMessage(c, { intake: opts.intake });
  if (!r.source) return { unique_id: null, reason: r.reason, docs: [] };
  let recs = [];
  try { recs = (PARSERS[r.source.parser] || PARSERS.generic)(c, r.source) || []; } catch (e) { return { unique_id: null, reason: 'parser error', docs: [] }; }
  if (!recs.length) return { unique_id: null, reason: 'not an opportunity', docs: [] };
  const row = normalize(recs[0], r.source, { now: opts.now || new Date().toISOString(), from: c.from });
  const base = { track: row.Track, unique_id: row.UniqueID, source_id: r.source.id, source_message_id: c.id };
  const docs = [];
  for (const a of attachments || []) {
    const cls = classifyDocument({ filename: a.filename, mime: a.mime, subject: c.subject, text: a.text });
    const d = Object.assign({}, base, { category: cls.category, filename: safeFilename(a.filename), mime: a.mime || null, size_bytes: a.size == null ? null : Number(a.size),
      sha256: a.sha256 || null, storage_provider: (REGISTRY.pipeline.documents || {}).storage_provider || 'supabase' });
    d.storage_path = storagePath(d); docs.push(d);
  }
  const links = new Set(((c.text || '') + ' ' + (c.html || '')).match(DOC_LINK_RE) || []);
  for (const u of links) {
    const fn = decodeURIComponent(u.split('?')[0].split('/').pop() || 'document');
    const cls = classifyDocument({ filename: fn, subject: c.subject });
    docs.push(Object.assign({}, base, { category: cls.category, filename: safeFilename(fn), mime: null, size_bytes: null, sha256: null, storage_provider: 'external_link', storage_path: null, source_url: u }));
  }
  return Object.assign({ reason: r.reason }, base, dedupeDocuments(docs));
}
