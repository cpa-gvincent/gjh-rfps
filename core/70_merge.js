// core/70_merge.js — dedupe (UniqueID + alias keys) and change detection -> ChangeLog rows.
const TRACKED_FIELDS = { license: ['Title', 'DueDate', 'Link', 'EstimatedValue', 'PartnerStatus', 'Status'], project: ['Stage', 'DueDate', 'NextStep', 'Customer', 'EstimatedValue', 'Status'] };
// a more specific engagement type upgrades the row (e.g. a co-sell thread later formalised as a services registration)
const ENGAGEMENT_RANK = { enablement: 1, program_change: 1, referral: 2, co_sell: 2, poc: 3, proposal: 4, deal_registration: 5, services_registration: 5 };
const PRESERVE_FIELDS = ['Status', 'ClickUpTaskID', 'DriveLink'];   // owned by humans / ClickUp once set
function aliasKeys(row) {
  const keys = [String(row.UniqueID || '')];
  const uid = keys[0];
  let m;
  if ((m = uid.match(/^ZOOM-?DR-(\d+)$/i))) keys.push('ZOOMDR:' + m[1]);
  if ((m = String(row.PartnerRef || '').match(/^DR-(\d+)$/))) keys.push('ZOOMDR:' + m[1]);
  const sol = (String(row.Notes || '').match(/Sol#:\s*([^;|\s]+)/i) || [])[1];
  if (sol && sol !== '-') keys.push('SOL:' + sol.toUpperCase());
  if (row.Track === 'project' && row.Partner && row.Customer) keys.push('PRJ:' + row.Partner + ':' + slug(row.Customer));
  if (row.Track === 'project' && row.Partner && row.PartnerRef) keys.push('PREF:' + row.Partner + ':' + row.PartnerRef);
  return keys.filter(Boolean);
}
function indexRows(rows) { const ix = new Map(); for (const r of rows) for (const k of aliasKeys(r)) if (!ix.has(k)) ix.set(k, r); return ix; }
function mergeRow(existing, incoming, ctx) {
  const changes = [];
  const track = existing.Track || incoming.Track;
  const meta = incoming._meta || {};
  const ts = (ctx && ctx.now) || new Date().toISOString();
  const src = incoming.SourceID || incoming.Source || 'pipeline';
  // ignore out-of-order events (older email than the last one applied)
  if (meta.eventDate && existing._lastEvent && meta.eventDate < existing._lastEvent) return { row: existing, changes };
  for (const f of TRACKED_FIELDS[track] || []) {
    if (f === 'Status') continue;
    const nv = incoming[f]; const ov = existing[f];
    if (nv === '' || nv == null) continue;
    if (String(nv) !== String(ov == null ? '' : ov)) { changes.push({ Timestamp: ts, UniqueID: existing.UniqueID, Track: track, Field: f, OldValue: ov == null ? '' : String(ov), NewValue: String(nv), Source: src }); existing[f] = nv; }
  }
  if (track === 'project' && (ENGAGEMENT_RANK[incoming.EngagementType] || 0) > (ENGAGEMENT_RANK[existing.EngagementType] || 0)) {
    for (const f of ['EngagementType', 'Title']) if (incoming[f] && incoming[f] !== existing[f]) { changes.push({ Timestamp: ts, UniqueID: existing.UniqueID, Track: track, Field: f, OldValue: String(existing[f] || ''), NewValue: String(incoming[f]), Source: src }); existing[f] = incoming[f]; }
  }
  for (const [k, v] of Object.entries(incoming)) if ((existing[k] === '' || existing[k] == null) && v !== '' && v != null && !PRESERVE_FIELDS.includes(k)) existing[k] = v;
  if (meta.close && existing.Status !== meta.close && !['Won', 'Lost'].includes(existing.Status)) {
    changes.push({ Timestamp: ts, UniqueID: existing.UniqueID, Track: track, Field: 'Status', OldValue: existing.Status, NewValue: meta.close, Source: src }); existing.Status = meta.close;
  }
  if (meta.reopen && existing.Status === 'Closed' && !(existing.DueDate && daysUntil(normDate(existing.DueDate)) < 0)) {
    changes.push({ Timestamp: ts, UniqueID: existing.UniqueID, Track: track, Field: 'Status', OldValue: 'Closed', NewValue: 'Reviewed', Source: src + ' (re-opened by partner status ' + (incoming.PartnerStatus || '') + ')' }); existing.Status = 'Reviewed';
  }
  if (changes.length && ['Curated', 'Pursuing'].includes(existing.Status)) existing.Notes = 'CHANGED WHILE ' + existing.Status.toUpperCase() + ' — review; ' + (existing.Notes || '');
  existing.LastChecked = incoming.LastChecked || ts;
  if (meta.eventDate) Object.defineProperty(existing, '_lastEvent', { value: meta.eventDate, writable: true, enumerable: false, configurable: true });
  return { row: existing, changes };
}
