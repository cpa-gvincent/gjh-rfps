// Node: "Classify + Plan Documents" (Code, Run Once for All Items). Gmail items with downloaded attachments -> core documentsForMessage
// -> one item per new document {json: doc plan, binary: {data}}. sha256 needs NODE_FUNCTION_ALLOW_BUILTIN=crypto (else null: link-level dedupe only).
let crypto = null; try { crypto = require('crypto'); } catch (e) { crypto = null; }
const out = [];
const items = $input.all();
for (let i = 0; i < items.length; i++) {
  const it = items[i]; const bin = it.binary || {}; const atts = []; const keyOf = {};
  for (const k of Object.keys(bin)) {
    let sha = null, size = null;
    try { const buf = await this.helpers.getBinaryDataBuffer(i, k); size = buf.length; if (crypto) sha = crypto.createHash('sha256').update(buf).digest('hex'); } catch (e) { /* metadata only */ }
    const a = { filename: bin[k].fileName || k, mime: bin[k].mimeType || null, size, sha256: sha }; atts.push(a); keyOf[a.filename] = k;
  }
  const plan = documentsForMessage(it.json, atts, {});
  if (!plan.unique_id) continue;
  for (const d of plan.docs) {
    if (d.storage_provider !== 'external_link' && !d.sha256) continue;
    const k = Object.keys(keyOf).find((f) => safeFilename(f) === d.filename);
    out.push({ json: { doc: d, upload: d.storage_provider !== 'external_link' }, binary: k ? { data: bin[keyOf[k]] } : undefined });
  }
}
return out;
