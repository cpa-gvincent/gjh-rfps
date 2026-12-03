// core/30_normalize.js — parser output -> track row (contract: contracts/gjh.opportunity.v1.schema.json).
function blankRow(track) { const o = {}; for (const c of trackCfg(track).columns) o[c] = ''; o.Track = track; return o; }
function detectPartner(text, fromAddr) {
  for (const [id, p] of Object.entries(REGISTRY.partners)) {
    if (fromAddr && senderMatch(fromAddr, (p.sender_domains || []).map((d) => '@' + d))) return id;
  }
  for (const [id, p] of Object.entries(REGISTRY.partners)) {
    const lr = p.license_signals && re(p.license_signals.products_re);
    if (lr && lr.test(text)) return id;
  }
  return '';
}
function normalize(rec, source, ctx) {
  const track = rec._track || (source && source.track) || 'license';
  const row = blankRow(track);
  const nowIsoStr = (ctx && ctx.now) || new Date().toISOString();
  if (track === 'license') {
    Object.assign(row, { Status: 'New' });
    for (const k of Object.keys(rec)) if (k in row) row[k] = rec[k] == null ? '' : rec[k];
    row.PostedDate = normDate(row.PostedDate); row.DueDate = normDate(row.DueDate);
    if (!row.Partner) row.Partner = (source && source.partner) || detectPartner(row.Title + ' ' + row.NAICS_Keywords, ctx && ctx.from);
  } else {
    Object.assign(row, { Status: 'Signal', Stage: 'Signal' });
    const map = { Agency: 'Customer', PostedDate: 'FirstSeen' };
    for (const k of Object.keys(rec)) { const t = map[k] || k; if (t in row) row[t] = rec[k] == null ? '' : rec[k]; }
    row.DueDate = normDate(row.DueDate);
    if (!row.Partner) row.Partner = (source && source.partner) || '';
  }
  row.Track = track; row.SourceID = (source && source.id) || row.SourceID || ''; row.LastChecked = nowIsoStr;
  Object.defineProperty(row, '_meta', { value: { close: rec._close, reopen: rec._reopen, amend: rec._amend, eventDate: rec._eventDate || '' }, enumerable: false });
  return row;
}
// Re-home a stored row when its classification changes (e.g. a v1 license row that is really a partner project).
function reclassify(row) {
  if (row.Track === 'project') return row;
  const hay = [row.Title, row.Agency, row.Source, row.Notes].join(' ');
  const pid = detectPartner(hay, '');
  const projectPartners = Object.entries(REGISTRY.partners).filter(([, p]) => (p.tracks || [])[0] === 'project').map(([id]) => id);
  const isGovBuyer = /\b(city|county|state|district|port|authority|university|college|school|department|agency|transit|water)\b/i.test(row.Agency || '');
  const partnerHit = projectPartners.find((id) => new RegExp('\\b' + REGISTRY.partners[id].name + '\\b', 'i').test(row.Source + ' ' + row.Title));
  if (partnerHit && !isGovBuyer) {
    const p = blankRow('project');
    const cust = /partner management|not stated/i.test(row.Agency || '') ? ((String(row.Title).match(/^(.+?)\s+deal\b/i) || [])[1] || '') : row.Agency;
    Object.assign(p, { UniqueID: row.UniqueID, Title: cust ? REGISTRY.partners[partnerHit].name + ': ' + cust + ' — deal registration' : row.Title, Customer: cust, Partner: partnerHit,
      EngagementType: /deal reg|registration/i.test(hay) ? 'deal_registration' : 'co_sell', Stage: /registration/i.test(hay) ? 'Registered' : 'Signal', Source: row.Source, Link: row.Link,
      FirstSeen: normDate(row.PostedDate), LastActivity: normDate(row.LastChecked), DueDate: normDate(row.DueDate), EstimatedValue: row.EstimatedValue, Status: 'Signal',
      LastChecked: row.LastChecked, DriveLink: row.DriveLink, ClickUpTaskID: row.ClickUpTaskID, Notes: 'Moved from Licenses (v1) by reclassify; ' + (row.Notes || '').slice(0, 300), Track: 'project', SourceID: row.SourceID || '' });
    return p;
  }
  if (!row.Partner) row.Partner = pid;
  row.Track = 'license';
  return row;
}
