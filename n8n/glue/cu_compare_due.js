// Node: "Compare Due Dates" (Code). Emits ONLY tasks whose ClickUp due date differs from the Sheet DueDate by > 1 day.
const src = $('Select Rows With Task').all();
const out = [];
$input.all().forEach((it, i) => {
  const s = src[i] && src[i].json; if (!s) return;
  const t = it.json || {};
  if (t.error || !t.id) return;                       // task deleted / API error: skip
  const target = Date.parse(s.DueDate + 'T17:00:00.000Z');
  const cur = t.due_date ? Number(t.due_date) : null;
  if (cur !== null && Math.abs(cur - target) < 36 * 3600 * 1000) return; // same day (tolerates timezone shift)
  out.push({ json: { UniqueID: s.UniqueID, taskId: s.taskId, newDueIso: s.DueDate + 'T17:00:00.000Z', oldDue: cur ? new Date(cur).toISOString().slice(0, 10) : '', newDue: s.DueDate, Timestamp: new Date().toISOString() } });
});
return out;
