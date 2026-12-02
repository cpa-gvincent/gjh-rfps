// core/95_delta.js — daily delta by content hash: new / changed / closed / unchanged, given the previous run's hashes.
// prev: { license: { UID: { content_hash, status } }, project: {...} }. Volatile fields (LastChecked, FitScore) are excluded from the hash.
const DELTA_VOLATILE = ['LastChecked', 'FitScore', 'ClickUpTaskID', 'DriveLink'];
function fnv1a(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, '0'); }
function contentHash(row) {
  const cols = trackCfg(row.Track || 'license').columns.filter((c) => !DELTA_VOLATILE.includes(c));
  const s = cols.map((c) => c + '=' + String(row[c] == null ? '' : row[c]).trim()).join('\u0001');
  return fnv1a(s) + hash(s).padStart(7, '0') + fnv1a(s.split('').reverse().join(''));
}
function computeDelta(prev, rows) {
  prev = prev || {}; const out = { new: [], changed: [], closed: [], reopened: [], unchanged: 0, hashes: [] };
  for (const track of ['license', 'project']) {
    const closedSt = trackCfg(track).closed_statuses || []; const p = prev[track] || {};
    for (const r of (rows && rows[track]) || []) {
      if (!r.UniqueID) continue;
      const row = Object.assign({ Track: track }, r); const h = contentHash(row); const before = p[r.UniqueID];
      out.hashes.push({ track, unique_id: r.UniqueID, content_hash: h, status: r.Status || null });
      if (!before) { out.new.push(row); continue; }
      if (before.content_hash === h) { out.unchanged++; continue; }
      const wasClosed = closedSt.includes(before.status); const isClosed = closedSt.includes(r.Status);
      if (isClosed && !wasClosed) out.closed.push(row); else if (!isClosed && wasClosed) out.reopened.push(row); else out.changed.push(row);
    }
  }
  out.counts = { new: out.new.length, changed: out.changed.length, closed: out.closed.length, reopened: out.reopened.length, unchanged: out.unchanged };
  return out;
}
