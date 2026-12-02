// Node: "Filter + Score SAM Results" (Code). SAM response -> core samRecords (type + NAICS/PSC filter) -> runPipeline (dedupe/score).
const existing = $('Read Existing Rows').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const sam = samRecords($input.all().map((it) => it.json || {}));
for (const n of sam.notes) console.log(n);
const res = runPipeline({ existing: { license: existing }, records: sam.records });
const touched = new Set(res.touched.license);
return res.rows.license.filter((r) => touched.has(r.UniqueID)).map((r) => ({ json: toSheetRow(r) }));
