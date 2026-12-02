// Node: "Build SAM Query" (Code). ONE combined call per day (no ncode; limit 1000) — NAICS/PSC filtering happens in code.
// Rate budget (sources/sam_gov.json): 10/day personal key -> monitor 1, change detection 2, reserve 7.
const S = sourceById('sam_gov'); const w = S.request.window;
const fmt = (d) => String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0') + '/' + d.getUTCFullYear();
const to = new Date(), from = new Date(Date.now() - (w.lookback_days || 1) * 86400000);
return [{ json: Object.assign({}, S.request.params, { [w.param_from]: fmt(from), [w.param_to]: fmt(to) }) }];
