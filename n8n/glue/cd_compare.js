// Node: "Compare + Build Changes" (Code, Run Once for All Items).
// Sources: SAM API responses ($input), amendment emails ($('Gmail Amendments')), Sheet rows ($('Read Opportunities')).
const nowIso = new Date().toISOString();
const rows = $('Read Opportunities').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const byId = new Map(rows.map((r) => [r.UniqueID, r]));
const results = new Map(); // UniqueID -> {row, changes[], DueDate, Title, Link, Notes}
const get = (uid) => {
  if (!results.has(uid)) { const r = byId.get(uid); results.set(uid, { row: r, changes: [], DueDate: normDate(r.DueDate), Title: r.Title || '', Link: r.Link || '', Notes: r.Notes || '' }); }
  return results.get(uid);
};

// ---- 1. SAM.gov API ----
const sel = $('Select SAM Rows').all();
const resp = $input.all();
resp.forEach((it, idx) => {
  const q = (sel[idx] && sel[idx].json) || {};
  if (!q.UniqueID || q.noop || !byId.has(q.UniqueID)) return;
  const res = get(q.UniqueID);
  const j = it.json || {};
  if (j.error || !Array.isArray(j.opportunitiesData)) { return; } // keep silent; LastChecked still updated
  const list = j.opportunitiesData.slice().sort((a, b) => String(b.postedDate).localeCompare(String(a.postedDate)));
  const o = list[0];
  if (!o) return;
  const newDue = o.responseDeadLine ? String(o.responseDeadLine).slice(0, 10) : '';
  if (newDue && newDue !== res.DueDate) { res.changes.push({ Field: 'DueDate', OldValue: res.DueDate, NewValue: newDue, Source: 'SAM.gov API' }); res.DueDate = newDue; }
  if (o.title && String(o.title).slice(0, 200) !== String(res.Title).slice(0, 200)) { res.changes.push({ Field: 'Title', OldValue: res.Title, NewValue: String(o.title).slice(0, 200), Source: 'SAM.gov API' }); res.Title = String(o.title).slice(0, 200); }
  if (o.noticeId && ('SAM-' + o.noticeId) !== q.UniqueID) { const l = 'https://sam.gov/opp/' + o.noticeId + '/view'; res.changes.push({ Field: 'NoticeId', OldValue: q.UniqueID.replace(/^SAM-/, ''), NewValue: o.noticeId, Source: 'SAM.gov API' }); res.Link = l; }
  if (/award/i.test(o.type || '')) res.changes.push({ Field: 'NoticeType', OldValue: '', NewValue: o.type + ' - consider Closed', Source: 'SAM.gov API' });
  if (String(o.active || '').toLowerCase() === 'no') res.changes.push({ Field: 'Active', OldValue: 'Yes', NewValue: 'No (archived) - consider Closed', Source: 'SAM.gov API' });
});

// ---- 2. Amendment emails ----
for (const it of $('Gmail Amendments').all()) {
  const m = it.json || {};
  if (!m.id) continue;
  const subject = String(m.subject || '');
  const body = String(m.text || stripHtml(m.html) || m.snippet || '').slice(0, 20000);
  const text = subject + '\n' + body;
  const sols = parseSolNumbers(text);
  if (!sols.length) continue;
  for (const r of rows) {
    if (['Closed', 'NoBid'].includes(String(r.Status || '').trim())) continue;
    const notes = String(r.Notes || '').toUpperCase();
    if (!sols.some((s) => notes.includes(s))) continue;
    const res = get(r.UniqueID);
    if (res.Notes.includes('[msg:' + m.id + ']')) continue;
    const due = parseDueDate(text);
    const posted = m.date ? new Date(m.date).toISOString().slice(0, 10) : todayIso();
    if (due && due !== res.DueDate) { res.changes.push({ Field: 'DueDate', OldValue: res.DueDate, NewValue: due, Source: 'Gmail amendment' }); res.DueDate = due; }
    else res.changes.push({ Field: 'Amendment', OldValue: '', NewValue: subject.slice(0, 120), Source: 'Gmail amendment' });
    res.Notes += ' | Amend ' + posted + ': "' + subject.slice(0, 60) + '" [msg:' + m.id + ']';
  }
}

// ---- 3. Output one item per CHECKED row (SAM rows checked + any row touched by email) ----
const checkedIds = new Set([...resp.map((_, i) => sel[i] && sel[i].json && sel[i].json.UniqueID).filter(Boolean), ...results.keys()]);
const out = [];
for (const uid of checkedIds) {
  if (!byId.has(uid)) continue;
  const res = get(uid);
  out.push({ json: { UniqueID: uid, LastChecked: nowIso, DueDate: res.DueDate, Title: res.Title, Link: res.Link, Notes: res.Notes, changes: res.changes, changed: res.changes.length > 0, Timestamp: nowIso } });
}
if (!out.length) return [{ json: { noop: true } }];
return out;
