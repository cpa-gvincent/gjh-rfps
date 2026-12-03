// Node: "Select Rows With Task" (Code). Open rows that already have a ClickUp task and a due date.
const out = [];
for (const it of $('Read Opportunities').all()) {
  const r = it.json;
  if (!r || !r.UniqueID || !String(r.ClickUpTaskID || '').trim()) continue;
  if (['Closed', 'NoBid'].includes(String(r.Status || '').trim())) continue;
  const due = normDate(r.DueDate); if (!due) continue;
  out.push({ json: { UniqueID: r.UniqueID, taskId: String(r.ClickUpTaskID).trim(), DueDate: due } });
}
return out;
