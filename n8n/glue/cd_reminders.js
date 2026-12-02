// Node: "Build Reminders" (Code). ALWAYS emits exactly one item. Due within 3 days, plus overdue-but-open rows.
const REMIND_DAYS = 3;
const rows = $('Read Opportunities').all().map((i) => i.json).filter((r) => r && r.UniqueID);
const reminders = [], overdue = [];
for (const r of rows) {
  const st = String(r.Status || '').trim();
  if (['Closed', 'NoBid'].includes(st)) continue;
  const due = normDate(r.DueDate); if (!due) continue;
  const d = daysUntil(due);
  const rec = { UniqueID: r.UniqueID, Title: r.Title, DueDate: due, days: d, Status: st, FitScore: r.FitScore, Link: r.Link };
  if (d >= 0 && d <= REMIND_DAYS) reminders.push(rec);
  else if (d < 0 && ['Curated', 'Pursuing'].includes(st)) overdue.push(rec);
}
reminders.sort((a, b) => a.days - b.days);
return [{ json: { kind: 'reminders', reminders, overdue } }];
