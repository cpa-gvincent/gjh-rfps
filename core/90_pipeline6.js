// core/90_pipeline6.js — next-6-months pipeline: open licenses/projects due in [today, today+N months) + undated active projects,
// ranked by FitScore + urgency, bucketed by month, with a next action. Params: config/pipeline.json -> pipeline_6mo. Mirrors rfps.v_pipeline_6mo.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function addMonthsIso(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000); }
function nextAction(it) {
  if (it.track === 'project') {
    if (it.next_step) return it.next_step;
    return ({ Registered: 'Advance registration with partner; confirm customer contact', Qualified: 'Send proposal / SOW', Proposal: 'Follow up on proposal decision',
      PoC: 'Run PoC against agreed success criteria', Negotiation: 'Close terms and get signature' })[it.stage] || 'Qualify opportunity';
  }
  for (const r of (REGISTRY.pipeline.pipeline_6mo || {}).next_action_rules || []) {
    if (r.uid_prefix && String(it.unique_id).startsWith(r.uid_prefix) && (!r.status || r.status.includes(it.status))) return fill(r.text, { due: it.due_date || 'n/a' });
  }
  if (!it.due_date) return 'Confirm solicitation and due date';
  if (it.status === 'Submitted') return 'Await award decision';
  if (it.status === 'Pursuing') return 'Finalize and submit by ' + it.due_date;
  if (it.status === 'Reviewed' || it.status === 'Curated') return 'Prepare response; due ' + it.due_date;
  const g = addMonthsIso(it.due_date, 0); const goNo = daysBetween(it.today, g) > 7 ? new Date(Date.parse(g + 'T00:00:00Z') - 7 * 86400000).toISOString().slice(0, 10) : it.today;
  return 'Review documents and decide go/no-go by ' + goNo;
}
function pipeline6mo(rows, nowIso) {
  const P = REGISTRY.pipeline.pipeline_6mo || {};
  const today = String(nowIso || new Date().toISOString()).slice(0, 10);
  const end = addMonthsIso(today, P.horizon_months || 6);
  const bonuses = (P.urgency_bonus || []).slice().sort((a, b) => a.within_days - b.within_days);
  const stages = P.active_project_stages || [];
  const minUndated = P.include_undated_licenses_min_score == null ? 101 : P.include_undated_licenses_min_score;
  const items = [];
  for (const track of ['license', 'project']) {
    const closed = trackCfg(track).closed_statuses || [];
    for (const r of (rows && rows[track]) || []) {
      if (closed.includes(r.Status)) continue;
      const due = normDate(r.DueDate); const score = Number(r.FitScore) || 0;
      let keep = false;
      if (due) keep = due >= today && due < end;
      else keep = track === 'project' ? stages.includes(r.Stage) : score >= minUndated;
      if (!keep) continue;
      const days = due ? daysBetween(today, due) : null;
      let bonus = 0; if (days != null) for (const b of bonuses) if (days <= b.within_days) { bonus = b.bonus; break; }
      const it = { track, unique_id: r.UniqueID, title: r.Title, org: r.Agency || r.Customer || r.Partner || '', link: r.Link || '', due_date: due || null, days_left: days,
        status: r.Status, stage: r.Stage || null, fit_score: score, urgency_bonus: bonus, priority: score + bonus, next_step: r.NextStep || '', today,
        month_bucket: due ? due.slice(0, 7) : 'undated', source: r.Source || '' };
      it.next_action = nextAction(it); delete it.today; delete it.next_step;
      items.push(it);
    }
  }
  const byPri = (a, b) => b.priority - a.priority || String(a.due_date || '9').localeCompare(String(b.due_date || '9'));
  const buckets = [];
  for (let i = 0; i < (P.horizon_months || 6); i++) {
    const m = addMonthsIso(today.slice(0, 7) + '-01', i).slice(0, 7);
    buckets.push({ month: m, label: MONTH_NAMES[+m.slice(5, 7) - 1] + ' ' + m.slice(0, 4), items: items.filter((x) => x.month_bucket === m).sort(byPri) });
  }
  buckets.push({ month: 'undated', label: 'Undated (active)', items: items.filter((x) => x.month_bucket === 'undated').sort(byPri) });
  return { from: today, to: end, count: items.length, buckets };
}
