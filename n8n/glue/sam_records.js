// Node: "Filter + Score SAM Results" (Code). SAM response -> PARSERS.sam_api -> NAICS/PSC/type filter -> runPipeline (dedupe/score).
const L = trackCfg('license').eligibility;
const NAICS = new Set([...(L.naics_primary || []), ...(L.naics_secondary || [])]);
const PSC = new Set(L.psc_license || []);
const KEEP_TYPES = /solicitation|combined synopsis|sources sought|presolicitation|special notice/i;
const existing = $('Read Existing Rows').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const records = [];
for (const it of $input.all()) {
  const j = it.json || {};
  if (!Array.isArray(j.opportunitiesData)) { if (j.error) console.log('SAM error ' + JSON.stringify(j.error).slice(0, 300)); continue; }
  if (j.totalRecords > (j.limit || 1000)) console.log('SAM totalRecords ' + j.totalRecords + ' > limit; raise offset paging after SAM role (1,000/day)');
  for (const o of j.opportunitiesData) {
    if (!KEEP_TYPES.test(o.type || o.baseType || '') || /award/i.test(o.type || '')) continue;
    if (!NAICS.has(String(o.naicsCode || '')) && !PSC.has(String(o.classificationCode || '').toUpperCase())) continue;
    for (const rec of PARSERS.sam_api(o)) records.push({ record: rec, sourceId: 'sam_gov' });
  }
}
const res = runPipeline({ existing: { license: existing }, records });
const touched = new Set(res.touched.license);
return res.rows.license.filter((r) => touched.has(r.UniqueID)).map((r) => ({ json: toSheetRow(r) }));
