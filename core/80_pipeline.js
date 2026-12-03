// core/80_pipeline.js — orchestration: route -> parse -> normalize -> filter -> dedupe/merge -> score -> status.
// Pure function over arrays so the same code runs in n8n Code nodes, the local runner and tests.
function runPipeline(input) {
  const now = input.now || new Date().toISOString();
  const store = { license: (input.existing && input.existing.license || []).map((r) => Object.assign({}, r)), project: (input.existing && input.existing.project || []).map((r) => Object.assign({}, r)) };
  const out = { touched: { license: new Set(), project: new Set() }, created: { license: new Set(), project: new Set() }, changes: [], dropped: [], unrouted: [], errors: [] };
  // 1) re-home stored rows whose classification changed (v1 had one track)
  if (input.reclassify) {
    for (const r of store.license.splice(0)) { const n = reclassify(r); store[n.Track].push(n); if (n.Track === 'project') { out.touched.project.add(n.UniqueID); out.changes.push({ Timestamp: now, UniqueID: n.UniqueID, Track: 'project', Field: 'Track', OldValue: 'license', NewValue: 'project', Source: 'reclassify' }); } }
  }
  const ix = { license: indexRows(store.license), project: indexRows(store.project) };
  // 2) messages, oldest first so status transitions apply in order
  const msgs = (input.messages || []).map(toMsgCtx).sort((a, b) => (msgDateIso(a.date) || '').localeCompare(msgDateIso(b.date) || ''));
  for (const c of msgs) {
    const r = routeMessage(c, { intake: input.intake });
    if (!r.source) { out.unrouted.push({ id: c.id, subject: c.subject, from: c.from, reason: r.reason }); continue; }
    const parser = PARSERS[r.source.parser] || PARSERS.generic;
    let recs = [];
    try { recs = parser(c, r.source) || []; } catch (e) { out.errors.push({ id: c.id, source: r.source.id, error: String(e && e.message || e) }); continue; }
    if (!recs.length) { out.dropped.push({ id: c.id, subject: c.subject, source: r.source.id, reason: 'parser: not an opportunity' }); continue; }
    for (const rec of recs) {
      const row = normalize(rec, r.source, { now, from: c.from });
      const fr = filterRow(row, r.source, { subject: c.subject, keepPast: input.keepPast });
      if (!fr.keep) { out.dropped.push({ id: c.id, uid: row.UniqueID, subject: c.subject, source: r.source.id, reason: fr.reason }); continue; }
      upsert(row, r.source);
    }
  }
  // 3) direct records (API sources such as SAM.gov already parsed upstream)
  for (const { record, sourceId } of input.records || []) {
    const s = sourceById(sourceId) || { id: sourceId, track: 'license' };
    const row = normalize(record, s, { now });
    const fr = filterRow(row, s, {});
    if (!fr.keep) { out.dropped.push({ uid: row.UniqueID, source: s.id, reason: fr.reason }); continue; }
    upsert(row, s);
  }
  function upsert(row, source) {
    const T = row.Track; const hit = aliasKeys(row).map((k) => ix[T].get(k)).find(Boolean);
    if (hit) { const m = mergeRow(hit, row, { now }); out.changes.push(...m.changes); out.touched[T].add(hit.UniqueID); for (const k of aliasKeys(hit)) ix[T].set(k, hit); }
    else {
      const meta = row._meta || {};
      if (meta.close) row.Status = meta.close;
      if (meta.eventDate) Object.defineProperty(row, '_lastEvent', { value: meta.eventDate, writable: true, enumerable: false, configurable: true });
      store[T].push(row); for (const k of aliasKeys(row)) ix[T].set(k, row); out.created[T].add(row.UniqueID); out.touched[T].add(row.UniqueID);
      out.changes.push({ Timestamp: now, UniqueID: row.UniqueID, Track: T, Field: '(new)', OldValue: '', NewValue: row.Title, Source: source.id });
    }
  }
  // 4) score + status for every row (config may have changed since last run)
  for (const T of ['license', 'project']) for (const row of store[T]) {
    const s = scoreRow(row); const prev = row.FitScore;
    row.FitScore = s.score;
    const st = statusFor(row, s.score);
    if (st !== row.Status) { out.changes.push({ Timestamp: now, UniqueID: row.UniqueID, Track: T, Field: 'Status', OldValue: row.Status, NewValue: st, Source: 'rules' }); row.Status = st; }
    if (prev !== '' && prev != null && Math.abs(Number(prev) - s.score) >= 10 && !out.created[T].has(row.UniqueID)) out.changes.push({ Timestamp: now, UniqueID: row.UniqueID, Track: T, Field: 'FitScore', OldValue: String(prev), NewValue: String(s.score), Source: 'rescore' });
  }
  const sortRows = (a, b) => (Number(b.FitScore) || 0) - (Number(a.FitScore) || 0);
  return {
    rows: { license: store.license.sort(sortRows), project: store.project.sort(sortRows) },
    created: { license: [...out.created.license], project: [...out.created.project] },
    touched: { license: [...out.touched.license], project: [...out.touched.project] },
    changes: out.changes, dropped: out.dropped, unrouted: out.unrouted, errors: out.errors,
  };
}
// Compact projection for sinks: only the columns of the track, in order.
function toSheetRow(row) { const o = {}; for (const c of trackCfg(row.Track).columns) o[c] = row[c] == null ? '' : row[c]; return o; }
