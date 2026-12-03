// Node: "Route + Parse + Score" (Code, Run Once for All Items). Generic registry-driven intake for one track.
// __TRACK__ and __INTAKE__ are filled by n8n/build.py from config. Emits rows (_kind=row) and ChangeLog entries (_kind=log).
const TRACK = '__TRACK__';
const INTAKE = __INTAKE__;
const existing = $('Read Existing Rows').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const msgs = $('Gmail Trigger').all().map((i) => i.json);
const res = runPipeline({ existing: { [TRACK]: existing }, messages: msgs, intake: INTAKE });
const touched = new Set(res.touched[TRACK]);
const rows = res.rows[TRACK].filter((r) => touched.has(r.UniqueID)).map(toSheetRow);
const logs = res.changes.filter((c) => c.Track === TRACK && c.Field !== 'FitScore');
if (res.errors.length) console.log('parser errors: ' + JSON.stringify(res.errors).slice(0, 2000));
return rows.map((r) => ({ json: Object.assign({ _kind: 'row' }, r) })).concat(logs.map((l) => ({ json: Object.assign({ _kind: 'log' }, l) })));
