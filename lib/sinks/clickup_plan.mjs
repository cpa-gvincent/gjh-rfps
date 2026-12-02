// lib/sinks/clickup_plan.mjs — dry-run ClickUp sink: which rows WOULD be created/updated. n8n "OPB - ClickUp Sync" does the writes.
export function clickupPlan(registry, rows) {
  const plan = [];
  for (const [track, list] of Object.entries(rows)) {
    const t = registry.tracks[track]; const th = t.thresholds.curate;
    for (const r of list) {
      if (t.closed_statuses.includes(r.Status) || r.ClickUpTaskID) continue;
      if (r.Status === 'Curated' || Number(r.FitScore) >= th) plan.push({ track, list_id: t.clickup.list_id, list_name: t.clickup.list_name, action: r.Status === 'Curated' ? 'create' : 'create_after_curation', UniqueID: r.UniqueID, name: r.Title, FitScore: r.FitScore, DueDate: r.DueDate, Link: r.Link });
    }
  }
  return plan;
}
