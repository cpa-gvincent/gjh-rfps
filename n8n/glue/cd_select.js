// Node: "Select SAM Rows" (Code). Rate-limited: at most MAX_CALLS SAM lookups/day, only open SAM rows due within DUE_WITHIN_DAYS.
const S = sourceById('sam_gov');
const MAX_CALLS = (S.rate_limit && S.rate_limit.budget && S.rate_limit.budget.change_detection) || 2;
const DUE_WITHIN_DAYS = 3;
const closed = trackCfg('license').closed_statuses;
const rows = $('Read Opportunities').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const fmt = (d) => String(d.getUTCMonth() + 1).padStart(2, '0') + '/' + String(d.getUTCDate()).padStart(2, '0') + '/' + d.getUTCFullYear();
const to = new Date(), from = new Date(Date.now() - 364 * 86400000);
const cand = rows.filter((r) => String(r.UniqueID).startsWith('SAM-') && !closed.includes(String(r.Status || '').trim()))
  .filter((r) => { const d = daysUntil(normDate(r.DueDate)); return d != null && d >= 0 && d <= DUE_WITHIN_DAYS; })
  .sort((a, b) => normDate(a.DueDate).localeCompare(normDate(b.DueDate)));
const out = cand.slice(0, MAX_CALLS).map((r) => {
  const sol = (String(r.Notes || '').match(/Sol#:([^;|\s]+)/i) || [])[1];
  const q = { UniqueID: r.UniqueID, postedFrom: fmt(from), postedTo: fmt(to), limit: 10 };
  if (sol && sol !== '-') q.solnum = sol; else q.noticeid = String(r.UniqueID).replace(/^SAM-/, '');
  return { json: q };
});
return out.length ? out : [{ json: { noop: true } }];
