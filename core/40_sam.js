// core/40_sam.js — SAM.gov API response -> license records (type + NAICS/PSC filter from config/tracks/license.json). Shared by n8n and run-delta.
function samRecords(responses) {
  const L = trackCfg('license').eligibility || {};
  const NAICS = new Set([].concat(L.naics_primary || [], L.naics_secondary || []).map(String));
  const PSC = new Set((L.psc_license || []).map((x) => String(x).toUpperCase()));
  const KEEP = /solicitation|combined synopsis|sources sought|presolicitation|special notice/i;
  const out = { records: [], skipped: 0, notes: [] };
  for (const j of [].concat(responses || [])) {
    if (!j || !Array.isArray(j.opportunitiesData)) { if (j && j.error) out.notes.push('SAM error ' + JSON.stringify(j.error).slice(0, 300)); continue; }
    if (j.totalRecords > (j.limit || 1000)) out.notes.push('SAM totalRecords ' + j.totalRecords + ' > limit');
    for (const o of j.opportunitiesData) {
      if (!KEEP.test(o.type || o.baseType || '') || /award/i.test(o.type || '')) { out.skipped++; continue; }
      if (!NAICS.has(String(o.naicsCode || '')) && !PSC.has(String(o.classificationCode || '').toUpperCase())) { out.skipped++; continue; }
      for (const rec of PARSERS.sam_api(o)) out.records.push({ record: rec, sourceId: 'sam_gov' });
    }
  }
  return out;
}
function samQueryParams(fromDate, toDate) {   // Date objects -> query params (api_key added by the caller from a secret)
  const S = sourceById('sam_gov'); const w = S.request.window;
  const fmt = (d) => String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0') + '/' + d.getUTCFullYear();
  return Object.assign({}, S.request.params, { [w.param_from]: fmt(fromDate), [w.param_to]: fmt(toDate) });
}
